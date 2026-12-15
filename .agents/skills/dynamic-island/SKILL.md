---
name: dynamic-island
description: >-
  เพิ่ม ปรับ หรือแก้ปัญหา Dynamic Island ของเว็บ QCheck เมื่อผู้ใช้ขอแถบลอยประจำหน้า
  เช่น “เพิ่มตัวกรองใน Island”, “แจ้งเตือนผ่าน Dynamic Island”, “แก้ปุ่มย้อนกลับในแคปซูล”
  หรือ “debug PageIsland hover, scroll, or notices”.
---

# Goal

ให้ผู้ใช้เข้าถึงข้อมูลและคำสั่งของหน้าปัจจุบันผ่านแคปซูลกลางของ QCheck โดยคงตัวกรอง สิทธิ์ และสถานะให้ตรงกับหน้าหลักทั้งบนมือถือและเดสก์ท็อป

# Instructions

## 1. หาเจ้าของพฤติกรรมก่อนแก้

| งานที่ขอ | เปิดไฟล์ไหนก่อน | ตัดสินใจอย่างไร |
|---|---|---|
| เพิ่มปุ่ม ตัวนับ หรือแผงตัวกรองให้หน้าหนึ่ง | Client View ของหน้านั้น และ `components/shell/DynamicIslandProvider.tsx` | ค้นหา `<PageIsland` ที่มีอยู่ แล้วปรับ props ตรงนั้น |
| เปลี่ยนชื่อหรือปลายทางย้อนกลับเริ่มต้นหลายหน้า | `components/shell/routeMeta.ts` และ `components/shell/DynamicIsland.tsx` | ตรวจทั้งค่าเริ่มต้นตาม route และการกลับไปหน้าต้นทางที่เก็บ query ไว้ |
| เปลี่ยนเวลาปิดแจ้งเตือนหรือการแทนที่ข้อความ | `createIslandStore` ใน Provider | เวลาของข้อความเฉพาะรายการกำหนดผ่าน `durationMs` ได้ |
| แก้การกาง โฟกัส หรือรูปแบบตอนเลื่อน | `components/shell/DynamicIsland.tsx`, `components/shell/dynamic-island-motion.css` และ `app/app-theme.css` | ตรวจค่า state และแอตทริบิวต์ `data-*` ที่ shell สร้างก่อนแก้ CSS |
| แคปซูลหายบนหน้าตรวจหรือสแกน | `isIslandSuppressedRoute` และเงื่อนไขก่อน render ใน shell | หน้าตรวจ `/inspections/[id]` มี HUD ของตัวเอง ส่วนหน้า rework ใช้กฎคนละชุด หน้า scan ระงับแถบปกติแต่ยังมีทางแสดง notice |

`app/(app)/layout.tsx` วาง Provider และตัวแสดงผลกลางไว้แล้ว ส่วน `PageIsland` ลงทะเบียน config หลัง render และคืนค่า null ตัว store เก็บ config ที่ใช้งานอยู่ชุดเดียว หน้าที่มีหลายแท็บจึงควรรวมค่าจากแท็บปัจจุบันไว้ที่เจ้าของเดียว การลงทะเบียนพร้อมกันหลายจุดทำให้ค่าล่าสุดทับกัน

## 2. ประกอบแถบจากข้อมูลและคำสั่งที่หน้ามีอยู่

- **ชื่อและจำนวน** ใช้ `title` เมื่อชื่อเริ่มต้นไม่สื่อบริบท เช่น เลขแผน ใช้ `countLabel` สำหรับยอดที่รู้แล้ว ระหว่างโหลดให้คงความหมายของ “ยังไม่ทราบยอด” ไว้
- **สถานะงาน** ใช้ `statusBadge` พร้อมข้อความที่อ่านเข้าใจได้โดยไม่ต้องดูสี สำหรับรายงานให้อ่าน `getReportWorkflowIslandBadge` ใน `components/reports/ReportIslandPanel.tsx` เพื่อให้สถานะและจำนวนงานตีกลับตรงกับ workflow
- **คำสั่ง** ใช้ `href` สำหรับเปลี่ยนหน้า หรือ `onClick` สำหรับเรียก handler เดิม ถ้าเปิด dialog ใส่ `ariaHaspopup="dialog"` ใน object ของ action ใช้ `label` เป็นชื่อเต็มและ `shortLabel` เมื่อพื้นที่จำกัด ผูกการแสดง `primaryAction` และ `secondaryAction` กับสิทธิ์และความพร้อมของข้อมูลเหมือนปุ่มเดิม
- **ย้อนกลับ** เมื่อปล่อย `back` ว่าง shell เลือกปลายทางตาม route ใช้ `back={{ href, label }}` เมื่อต้องกำหนดปลายทางสำรอง และ `back={null}` เมื่อต้องซ่อนปุ่ม ลองเปิดหน้ารายละเอียดจากรายการที่กรองไว้แล้วกดย้อนกลับเพื่อตรวจ query
- **ตัวกรอง** ส่งฟอร์มใน `expandedContent` ใช้ค่าตัวกรองและตัวจัดการเดียวกับรายการ คำนวณ `activeFilterCount` จากค่าที่มีผลจริง และใส่ `filterSummary` เป็นข้อความสั้น เมื่อต้องพับหลังยืนยัน ให้เรียก `collapse()` จาก `useDynamicIslandActions()` เมื่อการยืนยันสำเร็จ ดูการใช้งานจริงใน `components/history/HistoryView.tsx`

ตัวอย่างส่วน JSX ใน Client View ที่มีตัวแปร total จากผลการค้นหาอยู่แล้ว

~~~tsx
import { PageIsland } from "@/components/shell/DynamicIslandProvider";

// วางใน JSX ที่ View คืนค่า
<PageIsland
  title="ประวัติใบงาน"
  countLabel={total === undefined ? undefined : `${total.toLocaleString("th-TH")} รายการ`}
  primaryAction={{ label: "งานของฉัน", shortLabel: "ใบงาน", href: "/jobs", icon: "arrow" }}
/>
~~~

## 3. แจ้งผลให้ตรงกับวงจรของงาน

เรียก `useDynamicIslandActions()` ที่ระดับบนสุดของ Client Component แล้วเรียก `notify` ใน handler ที่ทราบผลจริง Store แสดง notice ทีละรายการ ข้อความใหม่จะพับแผงที่กางอยู่ แทนข้อความเดิม และยกเลิกตัวจับเวลาเดิม ระบบ offline/sync ก็ใช้ช่องนี้ด้วย

| ความหมาย | ค่า tone ของ notice | อายุเริ่มต้น |
|---|---|---|
| งานกำลังทำ | loading | ค้างจนถูกแทนที่หรือปิด |
| ทำสำเร็จ / แจ้งข้อมูล | success / info | 4.5 วินาที |
| เตือนให้ตรวจสอบ | warning | 5 วินาที |
| ทำรายการล้มเหลว | error | 6 วินาที |

ตัวอย่างกรณีเปิดแผนซ้ำ ดูการจัดการผลจริงใน `components/plans/OpenPlanForm.tsx` เมื่อ API คืนแผนเดิม ให้ประกอบ `action` จากรหัสแผนนั้น

~~~tsx
const { notify, dismissNotice } = useDynamicIslandActions();

// ภายใน handler ที่พบแผนซ้ำ โดย existingPlanId มาจากผลของรายการนี้
const noticeId = notify({
  tone: "error",
  message: "มีแผนสำหรับรายการนี้แล้ว",
  action: { label: "ไปที่แผนเดิม", href: `/plans/${existingPlanId}` },
  prominent: true,
  durationMs: 0,
});
// เมื่อเคลียร์ข้อผิดพลาดเดิม ให้เรียก dismissNotice(noticeId)
~~~

`prominent` ทำให้ข้อความใช้พื้นที่ทั้งแคปซูลแม้เลื่อนหน้าลงมา ส่วน `durationMs: 0` กำหนดให้ค้าง เลือกสองค่านี้แยกกัน สำหรับงาน async ที่แจ้ง loading ให้จัดการทั้งทางสำเร็จและล้มเหลว หากต้องปิดข้อความภายหลังให้ใช้ ID ที่ได้จาก `notify` เพื่อให้ข้อความใหม่ของงานอื่นยังแสดงอยู่

## 4. วินิจฉัยจากอาการและตรวจผล

| อาการ | สิ่งที่ต้องลอง |
|---|---|
| อยู่บนสุดแล้วมองไม่เห็น | ตรวจ `disabled`, route และ `alwaysVisible` ก่อน แถบทั่วไปเริ่มแสดงที่ 56 px และซ่อนที่ 28 px หน้า home เริ่มที่ 32 px เมื่อกำหนด `enterThresholdPx` เอง จุดซ่อนคือค่าเข้า ลบ 28 โดยต่ำสุดเป็นศูนย์ |
| เปิดตัวกรองได้เฉพาะเมื่อใช้เมาส์ | ตรวจว่ามี `expandedContent` และมีปุ่มให้แตะหรือใช้คีย์บอร์ด โดยเฉพาะเมื่อใช้ `hideExpandButton` การ hover เปิดได้เมื่อแถบแสดงอยู่ ใช้เมาส์ เปิด hover ไว้ และไม่มี notice มาขวาง |
| แผงพับระหว่างพิมพ์หรือโฟกัสหาย | ลองเปิดด้วยปุ่มและด้วย hover แยกกัน พิมพ์ในช่องค้นหา เลื่อนเมาส์ออก แล้วทดสอบ Escape ขณะโฟกัสอยู่ในแผง และคลิกนอกแผง ตรวจว่าเปิดใหม่ได้และค่าตัวกรองยังตรงกับรายการ |
| ข้อความแสดงต่างกันหลังเลื่อน | ลองทั้งต้นหน้าและช่วงที่แถบแสดงอยู่ ข้อความปกติอาจแสดงเดี่ยวหรือขยายด้านข้าง ตรวจ `data-notice-solo`, `data-notice-side` และ `data-notice-prominent` |
| ปุ่มหรือเมนูถูกตัด | ทดสอบจอแคบด้วยข้อความไทยจริง สอง action พร้อมกัน และ dropdown หลังแอนิเมชันกางเสร็จ ตรวจโหมดลดการเคลื่อนไหวเมื่อแตะ CSS หรือ transition |

จากรากโปรเจกต์ รัน `npm test -- tests/shell-dynamic-island.test.ts` เพื่อตรวจ route, scroll, hover, notice และ badge ของรายงาน เมื่อเปลี่ยน interaction ให้ทดสอบขั้นตอนที่เปลี่ยนในเบราว์เซอร์ด้วย เช่น กรองรายการ เปิดรายละเอียด แล้วกลับมายังรายการเดิม รายงานผลคำสั่งกับสิ่งที่สังเกตในเบราว์เซอร์ตามที่ตรวจจริง

# Constraints

- ก่อนเขียนโค้ด Next.js ให้อ่านคู่มือที่เกี่ยวข้องใน `node_modules/next/dist/docs/` ตาม AGENTS.md โดยเฉพาะขอบเขต Client Component เมื่อ props มี callback
- ใช้ shell กลางสำหรับ UI ที่แชร์ทั้งแอป และจำกัดการแก้ที่ View เมื่องานมีผลเฉพาะหน้า ตรวจสิทธิ์ที่ API ตามเดิมแม้จะซ่อน action แล้ว
- คงชื่อที่โปรแกรมอ่านหน้าจอใช้กับปุ่ม การทำงานของ Escape และทางเปิดแผงบนจอสัมผัสเมื่อปรับรูปลักษณ์
