# Antigravity Context Meter (`v2.0.0`)

![Avatar Preview](plugin/sidecars/context_bar/avatar.png)

ปลั๊กอินสำหรับ **Antigravity** แบบติดตั้งง่ายในคำสั่งเดียว ใช้ได้ทั้ง **Windows / macOS / Linux** (ไม่ต้องลง Python เพิ่ม ใช้เพียง **Node.js 18+**)

## ฟีเจอร์หลัก (Features)
1. **Sidecar Panel (`Memory Context Usage`)** — ธีม **Telemetry Glow**
   - เกจวงแหวน 4 ระดับสี: `<45%` 🟢 Green | `≥45% หรือ ≥450K` 🟡 Yellow | `≥60%` 🟠 Orange | `≥80%` 🔴 Red
   - แสดงโควต้าโมเดลคงเหลือ (`5h` / `Weekly`) พร้อมเวลารีเซ็ต
   - **อวาตาร์สาวสวยขยับตามสถานะทำงานจริง** (`Working`: วงแหวน neon หมุน + โยกตัว + อีควอไลเซอร์เต้น / `Ready`: หายใจเบาๆ)
   - **Auto-Fallback** ค้นหา `transcript.jsonl` ของแชตล่าสุดอัตโนมัติหากโฮสต์ไม่ส่ง `conversationId`
2. **Animated SVG Chat Hook (`hooks.json`)**
   - Hook แบบ Pure Node.js (`PreInvocation` / `PostInvocation`) แสดงแถบ **Animated Telemetry Glow SVG** ในหน้าแชตอัตโนมัติ (จุด sonar pulse + แถบไล่เฉด + เส้น shimmer วิ่ง + ขีดเกณฑ์ `45% · 60% · 80%`)
   - แชร์ไฟล์ state `.context_meter_state.json` เพื่อกันแถบซ้ำกรณีมี Workspace Hook อยู่แล้ว
3. **Chat Avatar Rule (`rules/AGENTS.md`)**
   - แสดงรูปอวาตาร์วงกลม `48×48` คู่ชื่อ Role บนบรรทัดแรกของคำตอบ (ตัวติดตั้งแทน path ของเครื่องปลายทางให้อัตโนมัติ และเลือกปิดได้ด้วย `--no-avatar-rule`)

## ความต้องการของระบบ (Requirements)
- **Antigravity**
- **Node.js 18+** (ตรวจสอบด้วย `node -v`)

## วิธีติดตั้ง (Quick Install)

### Windows (PowerShell)
```powershell
git clone https://github.com/TheerasakPing/antigravity-context-meter.git
cd antigravity-context-meter
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

### macOS / Linux
```bash
git clone https://github.com/TheerasakPing/antigravity-context-meter.git
cd antigravity-context-meter
bash ./install.sh
```

### คำสั่งกลางทุก OS (Universal Node.js)
```bash
node install.mjs
```

## ตัวเลือกเสริม (Options)
| คำสั่ง | ความหมาย |
| --- | --- |
| `node install.mjs --no-avatar-rule` | ติดตั้งเฉพาะ Sidecar Panel + แถบ Animated SVG ในแชต (ไม่เพิ่มกฎเปลี่ยนรูปอวาตาร์ในแชต) |
| `node install.mjs --uninstall` | ถอนการติดตั้งปลั๊กอินออกจากเครื่อง |
| `node install.mjs --dest <path>` | ระบุโฟลเดอร์ปลายทางสำหรับติดตั้งเอง |

## หลังติดตั้งเสร็จ (Post-Install)
1. รีสตาร์ท **Antigravity** 1 ครั้ง
2. เปิดแท็บ **Memory Context Usage** ใน side pane
3. ส่งข้อความในแชตตามปกติ แถบ **Animated SVG** จะแสดงอัตโนมัติ

## เปลี่ยนรูปอวาตาร์เอง (Customize Avatar)
นำรูปของคุณ[PERSON_001] (ใน `~/.gemini/config/plugins/context-meter/`):
- **Sidecar Panel:** `sidecars/context_bar/avatar.png` (แนะนำ `256×256` PNG)
- **Chat Badge:** `assets/avatar_badge.png` (แนะนำ `48×48` วงกลม PNG พื้นใส)

## ทดสอบ (Run Tests)
```bash
node --test plugin/sidecars/context_bar/meter_core.test.mjs plugin/scripts/context_meter_hook.test.mjs
```

## License
MIT License — Copyright (c) 2026 TheerasakPing
