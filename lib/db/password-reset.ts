import "server-only";
import bcrypt from "bcryptjs";
import { getPool, sql } from "@/lib/db/pool";
import { MAX_VERIFY_ATTEMPTS, verifyTempPassword } from "@/lib/auth/password-reset";

const SAFE_IDENT = /^[A-Za-z0-9_]+$/;

function dataCenterDb(): string {
  const name = process.env.DATA_CENTER_DB?.trim() || "DATA_CENTER";
  if (!SAFE_IDENT.test(name)) {
    throw new Error("Invalid DATA_CENTER_DB identifier");
  }
  return `[${name}]`;
}

export type DataCenterEmployee = {
  no: string;
  firstName: string | null;
  lastName: string | null;
  email: string;
  displayName: string;
};

type EmployeeLookupRow = {
  No: string;
  First_Name: string | null;
  Last_Name: string | null;
  E_Mail: string | null;
};

type RateLimitRow = {
  RecentCount: number;
  SecondsSinceLast: number | null;
};

type ActiveResetRow = {
  ResetId: number;
  TempPasswordHash: string;
  FailedAttempts: number;
};

export async function passwordResetTableReady(): Promise<boolean> {
  const dc = dataCenterDb();
  const pool = await getPool();
  const result = await pool.request().query<{ Ready: number }>(`
    SELECT CASE WHEN OBJECT_ID(N'${dc}.[dbo].[PasswordReset]', 'U') IS NOT NULL THEN 1 ELSE 0 END AS Ready
  `);
  return result.recordset[0]?.Ready === 1;
}

export async function lookupDataCenterEmployee(identifier: string): Promise<DataCenterEmployee | null> {
  const dc = dataCenterDb();
  const pool = await getPool();
  const result = await pool
    .request()
    .input("Identifier", sql.NVarChar(255), identifier)
    .query<EmployeeLookupRow>(`
      SELECT TOP (1)
        LTRIM(RTRIM([No])) AS [No],
        [First_Name],
        [Last_Name],
        LTRIM(RTRIM(ISNULL([E_Mail], ''))) AS [E_Mail]
      FROM ${dc}.[dbo].[Employee]
      WHERE LTRIM(RTRIM([No])) = @Identifier
         OR LOWER(LTRIM(RTRIM(ISNULL([E_Mail], '')))) = LOWER(@Identifier)
    `);

  const row = result.recordset[0];
  if (!row) return null;
  const displayName =
    [row.First_Name, row.Last_Name]
      .filter((part): part is string => Boolean(part && part.trim()))
      .join(" ")
      .trim() || row.No;
  return {
    no: row.No,
    firstName: row.First_Name,
    lastName: row.Last_Name,
    email: row.E_Mail?.trim() || "",
    displayName,
  };
}

export async function getPasswordResetRateLimit(employeeNo: string): Promise<{
  recentCount: number;
  secondsSinceLast: number | null;
}> {
  const dc = dataCenterDb();
  const pool = await getPool();
  const result = await pool
    .request()
    .input("EmployeeNo", sql.NVarChar(50), employeeNo)
    .query<RateLimitRow>(`
      SELECT
        COUNT(*) AS RecentCount,
        DATEDIFF(SECOND, MAX(CreatedAt), SYSDATETIME()) AS SecondsSinceLast
      FROM ${dc}.[dbo].[PasswordReset]
      WHERE EmployeeNo = @EmployeeNo
        AND CreatedAt >= DATEADD(MINUTE, -60, SYSDATETIME())
    `);

  const row = result.recordset[0];
  return {
    recentCount: row?.RecentCount ?? 0,
    secondsSinceLast: row?.SecondsSinceLast ?? null,
  };
}

export async function createPasswordResetRecord(input: {
  employeeNo: string;
  emailSentTo: string;
  tempPasswordHash: string;
  ttlMinutes: number;
  programCode: string;
  requestedIp: string | null;
}): Promise<number | null> {
  const dc = dataCenterDb();
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    await new sql.Request(tx)
      .input("EmployeeNo", sql.NVarChar(50), input.employeeNo)
      .query(`
        UPDATE ${dc}.[dbo].[PasswordReset]
        SET UsedAt = SYSDATETIME()
        WHERE EmployeeNo = @EmployeeNo AND UsedAt IS NULL;
      `);

    const insertRes = await new sql.Request(tx)
      .input("EmployeeNo", sql.NVarChar(50), input.employeeNo)
      .input("EmailSentTo", sql.NVarChar(255), input.emailSentTo)
      .input("TempPasswordHash", sql.NVarChar(255), input.tempPasswordHash)
      .input("TtlMinutes", sql.Int, input.ttlMinutes)
      .input("ProgramCode", sql.NVarChar(50), input.programCode)
      .input("RequestedIp", sql.NVarChar(64), input.requestedIp)
      .query<{ ResetId: number }>(`
        INSERT INTO ${dc}.[dbo].[PasswordReset]
          (EmployeeNo, EmailSentTo, TempPasswordHash, ExpiresAt, ProgramCode, RequestedIp)
        OUTPUT INSERTED.ResetId
        VALUES
          (@EmployeeNo, @EmailSentTo, @TempPasswordHash, DATEADD(MINUTE, @TtlMinutes, SYSDATETIME()), @ProgramCode, @RequestedIp);
      `);

    await tx.commit();
    return insertRes.recordset[0]?.ResetId ?? null;
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}

export async function deletePasswordResetRecord(resetId: number): Promise<void> {
  const dc = dataCenterDb();
  const pool = await getPool();
  await pool
    .request()
    .input("ResetId", sql.BigInt, resetId)
    .query(`DELETE FROM ${dc}.[dbo].[PasswordReset] WHERE ResetId = @ResetId`);
}

export type ConsumeResetResult =
  | { kind: "ok" }
  | { kind: "invalid" }
  | { kind: "wrong"; exhausted: boolean };

export async function consumePasswordResetAndUpdatePassword(input: {
  employeeNo: string;
  tempPassword: string;
  newPassword: string;
}): Promise<ConsumeResetResult> {
  const dc = dataCenterDb();
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const resetRes = await new sql.Request(tx)
      .input("EmployeeNo", sql.NVarChar(50), input.employeeNo)
      .query<ActiveResetRow>(`
        SELECT TOP (1) ResetId, TempPasswordHash, FailedAttempts
        FROM ${dc}.[dbo].[PasswordReset] WITH (UPDLOCK, HOLDLOCK)
        WHERE EmployeeNo = @EmployeeNo
          AND UsedAt IS NULL
          AND ExpiresAt > SYSDATETIME()
        ORDER BY ResetId DESC
      `);

    const activeReset = resetRes.recordset[0];
    if (!activeReset || activeReset.FailedAttempts >= MAX_VERIFY_ATTEMPTS) {
      await tx.rollback();
      return { kind: "invalid" };
    }

    const matched = verifyTempPassword(input.tempPassword, activeReset.TempPasswordHash);
    if (!matched) {
      const nextAttempts = activeReset.FailedAttempts + 1;
      await new sql.Request(tx)
        .input("ResetId", sql.BigInt, activeReset.ResetId)
        .input("MaxAttempts", sql.Int, MAX_VERIFY_ATTEMPTS)
        .query(`
          UPDATE ${dc}.[dbo].[PasswordReset]
          SET FailedAttempts = FailedAttempts + 1,
              UsedAt = CASE WHEN FailedAttempts + 1 >= @MaxAttempts THEN SYSDATETIME() ELSE UsedAt END
          WHERE ResetId = @ResetId
        `);
      await tx.commit();
      return { kind: "wrong", exhausted: nextAttempts >= MAX_VERIFY_ATTEMPTS };
    }

    const passwordHash = await bcrypt.hash(input.newPassword, 10);

    await new sql.Request(tx)
      .input("EmployeeNo", sql.NVarChar(50), input.employeeNo)
      .input("PasswordHash", sql.VarChar(255), passwordHash)
      .query(`
        UPDATE ${dc}.[dbo].[Employee]
        SET [PasswordHash] = @PasswordHash
        WHERE LTRIM(RTRIM([No])) = @EmployeeNo
      `);

    await new sql.Request(tx)
      .input("EmployeeNo", sql.NVarChar(50), input.employeeNo)
      .query(`
        UPDATE ${dc}.[dbo].[PasswordReset]
        SET UsedAt = SYSDATETIME()
        WHERE EmployeeNo = @EmployeeNo AND UsedAt IS NULL
      `);

    await tx.commit();
    return { kind: "ok" };
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}
