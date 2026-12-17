import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  readSession: vi.fn(),
  dbConfigured: vi.fn(),
  loadCentralUserState: vi.fn(),
  findLocalById: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({ readSession: mocks.readSession }));
vi.mock("@/lib/db/config", () => ({ dbConfigured: mocks.dbConfigured }));
vi.mock("@/lib/db/users", () => ({ loadCentralUserState: mocks.loadCentralUserState }));
vi.mock("@/lib/auth/local-runtime", () => ({
  getLocalStore: () => ({ findById: mocks.findLocalById }),
}));

import { getCurrentUser } from "@/lib/auth/dal";
import { AuthStateUnavailableError } from "@/lib/auth/errors";
import { ROLES } from "@/lib/auth/types";

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("QCHECK_AUTH", "central");
  mocks.dbConfigured.mockReturnValue(true);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("getCurrentUser with real DB configured", () => {
  it("checks DB before granting DEV access and allows active DEV accounts", async () => {
    mocks.readSession.mockResolvedValue({
      id: "2",
      employeeCode: "dev",
      fullName: "Dev User",
      programRole: "DEV",
      roles: [...ROLES],
      mustChangePassword: false,
    });
    mocks.loadCentralUserState.mockResolvedValue({
      id: "2",
      isActive: true,
      programRole: "DEV",
      roles: [],
    });

    const user = await getCurrentUser();
    expect(mocks.loadCentralUserState).toHaveBeenCalledWith("dev");
    expect(user).toMatchObject({
      id: "2",
      employeeCode: "dev",
      programRole: "DEV",
      roles: [...ROLES],
    });
  });

  it("denies a DEV session immediately when the DB account is deactivated", async () => {
    mocks.readSession.mockResolvedValue({
      id: "2",
      employeeCode: "dev",
      fullName: "Dev User",
      programRole: "DEV",
      roles: [...ROLES],
      mustChangePassword: false,
    });
    mocks.loadCentralUserState.mockResolvedValue({
      id: "2",
      isActive: false,
      programRole: "DEV",
      roles: [],
    });

    await expect(getCurrentUser()).resolves.toBeNull();
    expect(mocks.loadCentralUserState).toHaveBeenCalledWith("dev");
  });

  it("denies a DEV session immediately when the DB account is missing", async () => {
    mocks.readSession.mockResolvedValue({
      id: "2",
      employeeCode: "dev",
      fullName: "Dev User",
      programRole: "DEV",
      roles: [...ROLES],
      mustChangePassword: false,
    });
    mocks.loadCentralUserState.mockResolvedValue(null);

    await expect(getCurrentUser()).resolves.toBeNull();
  });

  it("applies DB role downgrade immediately even when the cookie claims DEV", async () => {
    mocks.readSession.mockResolvedValue({
      id: "2",
      employeeCode: "dev",
      fullName: "Former Dev",
      programRole: "DEV",
      roles: [...ROLES],
      mustChangePassword: false,
    });
    mocks.loadCentralUserState.mockResolvedValue({
      id: "2",
      isActive: true,
      programRole: "USER",
      roles: ["QC_INSPECTOR"],
    });

    const user = await getCurrentUser();
    expect(user).toMatchObject({
      id: "2",
      programRole: "USER",
      roles: ["QC_INSPECTOR"],
    });
  });

  it("denies non-DEV central users when missing from DB instead of falling back to cookie claims", async () => {
    mocks.readSession.mockResolvedValue({
      id: "10",
      employeeCode: "TRW0010",
      fullName: "Office User",
      programRole: "ADMIN",
      roles: ["ADMIN"],
      mustChangePassword: false,
    });
    mocks.loadCentralUserState.mockResolvedValue(null);

    await expect(getCurrentUser()).resolves.toBeNull();
  });

  it("applies DB programRole and sub-role downgrades for non-DEV central users", async () => {
    mocks.readSession.mockResolvedValue({
      id: "10",
      employeeCode: "TRW0010",
      fullName: "Former Admin",
      programRole: "ADMIN",
      roles: ["ADMIN", "QC_HEAD"],
      mustChangePassword: false,
    });
    mocks.loadCentralUserState.mockResolvedValue({
      id: "10",
      isActive: true,
      programRole: "USER",
      roles: [],
    });

    const user = await getCurrentUser();
    expect(user).toMatchObject({
      id: "10",
      programRole: "USER",
      roles: [],
    });
  });

  it("throws AuthStateUnavailableError on DB outage instead of falling back to cookie claims (DEV and non-DEV)", async () => {
    const dbErr = Object.assign(new Error("connect ECONNREFUSED"), {
      name: "ConnectionError",
      code: "ECONNREFUSED",
    });
    mocks.loadCentralUserState.mockRejectedValue(dbErr);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      mocks.readSession.mockResolvedValue({
        id: "2",
        employeeCode: "dev",
        fullName: "Dev User",
        programRole: "DEV",
        roles: [...ROLES],
      });
      await expect(getCurrentUser()).rejects.toBeInstanceOf(AuthStateUnavailableError);

      mocks.readSession.mockResolvedValue({
        id: "10",
        employeeCode: "TRW0010",
        fullName: "Office User",
        programRole: "USER",
        roles: ["QC_HEAD"],
      });
      await expect(getCurrentUser()).rejects.toBeInstanceOf(AuthStateUnavailableError);
    } finally {
      errSpy.mockRestore();
    }
  });

  it("throws AuthStateUnavailableError when LOCAL account verification hits a DB error", async () => {
    const dbErr = Object.assign(new Error("connect ETIMEOUT"), {
      name: "ConnectionError",
      code: "ETIMEOUT",
    });
    mocks.readSession.mockResolvedValue({
      id: "55",
      employeeCode: "F0001",
      fullName: "Field Tech",
      source: "LOCAL",
      roles: ["QC_INSPECTOR"],
    });
    mocks.findLocalById.mockRejectedValue(dbErr);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      await expect(getCurrentUser()).rejects.toBeInstanceOf(AuthStateUnavailableError);
    } finally {
      errSpy.mockRestore();
    }
  });
});
