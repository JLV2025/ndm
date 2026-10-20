# NDM — Network Device Manager

SSH-based configuration and log collection for Cisco IOS and Aruba OS switches and routers, with SQLite storage, web dashboard, and AI-powered log analysis.

## Features

- **Multi-vendor** — Cisco IOS, Cisco IOS XE, Cisco IOS Router, Aruba OS, Aruba OS CX
- **Web Dashboard** — React + MUI OLED Dark theme, purpose-built for network operations
- **Device Management** — Add, edit, delete devices; filter by type and location
- **Config Collection** — One-click retrieval of running-config, logs, interface status, routing table, and version info
- **AI Log Analysis** — Bring your own LLM API key; auto-extracts error mnemonics with priority-chain fallback (DeepSeek / Qwen); local caching for common errors; sanitized before sending to protect network security
- **Online Viewer** — Syntax-highlighted config viewer with version diff comparison
- **Alerts & Reports** — Anomaly detection (port down, config changes, version mismatches) with auto-generated remediation suggestions
- **Dashboard Charts** — Recharts visualization: device-type donut chart, port-status stacked bar chart, traffic Top 10 ranking, config-change trend line chart + heatmap
- **Front Panel Visualization** — Switch port status panel + router interface hierarchy tree, with stack support and sub-interface indentation
- **Basic Analysis** — Config completeness validation, interface status summary, utilization analysis, change detection
- **SQLite Storage** — All data in SQLite; running-config dual-tracked (file + DB); log deduplication by timestamp
- **Bilingual UI** — English / Chinese one-click toggle
- **Single-Port Deployment** — Frontend static files served directly by FastAPI

## Tech Stack

| Layer | Technology |
|-------|------------|
| Frontend | React 18 + TypeScript + MUI v5 + Recharts + React Flow + Vite 7 |
| Backend | Python FastAPI + Netmiko (SSH) + SQLite |
| AI | OpenAI-compatible API (DeepSeek / Qwen, etc.), priority-chain fallback, local cache |
| Theme | OLED Dark (#020617 background, #2DD46E accent), IBM Plex Sans + JetBrains Mono font |
| i18n | React Context i18n (zh / en) |

## Quick Start

### Prerequisites

- Python 3.9+ (`python3` on some systems)
- Node.js 18+
- Network devices accessible via SSH

### Install

> **Note:** Run all commands from the project root directory (`ndm/`).

```bash
# 1. Create a Python virtual environment (avoids system-wide conflicts)
python3 -m venv venv

# 2. Activate the virtual environment
# Linux / macOS:
source venv/bin/activate
# Windows (CMD):
venv\Scripts\activate
# Windows (PowerShell):
.\venv\Scripts\Activate.ps1

# 3. Install backend dependencies
pip install -r backend/requirements.txt

# 4. Install frontend dependencies
cd frontend && npm install && cd ..
```

### Development

```bash
# Make sure the virtual environment is activated, run from project root

# Terminal 1: Start backend (port 8002)
python backend/main.py

# Terminal 2: Start frontend (port 3000, proxies /api to backend)
cd frontend && npm run dev
```

Open `http://localhost:3000` in browser.

### Production Deployment

```bash
# Make sure the virtual environment is activated, run from project root

# 1. Build frontend
cd frontend && npm run build && cd ..

# 2. Start (frontend + backend on single port)
python backend/main.py
```

Open `http://localhost:8002` — the service listens on loopback only, so other machines cannot access it.

On Windows, double-click `start.bat` to launch. If `frontend/dist` already exists it starts the backend directly without rebuilding; run `start.bat build` after changing frontend sources.

### Uninstall

The project is fully self-contained — no registry entries, no system services, no scheduled tasks. To uninstall completely, delete the project folder:

```bash
# Windows (Explorer): right-click delete ndm/ folder
# Windows (CMD):
rmdir /s /q ndm
# Linux / macOS:
rm -rf ndm/
```

> If Python or Node.js was installed specifically for this project, uninstall them separately via system settings.

## Configuration

### Device Inventory (`config/devices.yaml`)

```yaml
devices:
  # Cisco IOS switch example
  - name: "BJQD1SWI01"
    ip: "10.210.255.100"
    type: "cisco_ios"
    platform: "cisco_ios"
    location: "Beijing"
    notes: "Core switch"

  # Aruba CX switch example
  - name: "BJQD1SWI02"
    ip: "10.210.255.101"
    type: "aruba_aoscx"
    platform: "aruba_6300"
    location: "Beijing"
    notes: "Aggregation switch"

  # Cisco IOS router example
  - name: "BJQD1RTW01"
    ip: "10.0.0.1"
    type: "cisco_ios_router"
    platform: "cisco_ios_router"
    location: "Beijing"
    notes: "WAN Router"
```

### Device Types

| type | Description | Suitable For |
|------|-------------|--------------|
| `cisco_ios` | Cisco IOS switch | Catalyst 2960/3560/3750 etc. |
| `cisco_ios_xe` | Cisco IOS XE | Catalyst 9200/9300/9500 etc. |
| `cisco_ios_router` | Cisco IOS router | ISR 1900/2900/4300, ASR etc. |
| `aruba_aoscx` | Aruba CX | CX 6100/6200/6300/6400 etc. |

### Global Settings (`config/settings.yaml`)

```yaml
data_root: "./data"        # Data storage directory
max_versions: 10            # Max weekly versions retained per device
ssh_timeout: 30             # SSH connection timeout (seconds)
```

## Workflow

1. Add devices via the web panel (name, IP, type, location)
2. Open device detail page, click "Collect Configuration"
3. Enter the device's SSH username and password
4. System SSHs into the device and collects configs, logs, and routing table
5. View and compare historical versions in the Viewer page

## Data Storage

All collected data is stored in SQLite (`data/ndm.db`). Only running-config retains a file copy for emergency recovery.

```
data/
├── ndm.db                   # SQLite database (primary storage)
├── YYYY-WW/                 # Weekly archive directories
│   └── {device-name}/
│       └── running-config.raw   # Dual-track (the only raw file kept)
└── {device-name}/           # Legacy data directories (backward compatible)
    └── YYYY-WW/
```

## Log AI Analysis

1. Navigate to "Log Analyzer" in sidebar → select device → check log entries → click "AI Analyze"
2. First time: configure LLM API Key via the settings dialog (gear icon)
3. Multi-provider priority chain: tried in order, auto-fallback on failure
4. Results are cached locally; identical errors hit the cache instantly next time
5. Device names/IPs are sanitized before sending to LLM, then restored in the response

## API Documentation

Once the backend is running, visit `http://localhost:8002/docs` for the Swagger UI.

## Project Structure

```
ndm/
├── backend/                 # FastAPI backend
│   ├── main.py              # Entry point, includes frontend hosting & SPA fallback
│   ├── api/                 # Routers: devices, collection, data, auth, stats
│   ├── services/            # Business logic: SSH collection, device management
│   ├── analyzers/           # Analysis: config validation, performance, change detection
│   ├── collectors/          # Netmiko SSH connection layer
│   └── utils/               # Storage, password management, config loading
├── frontend/                # React frontend
│   └── src/
│       ├── pages/           # Pages: Dashboard, DeviceList, DeviceDetail, Viewer, Login
│       ├── services/        # API calls + auth management
│       ├── components/      # Shared components (MatrixRain bg, FrontPanel etc.)
│       └── i18n/            # i18n translations (zh / en)
├── config/                  # YAML configuration files
├── data/                    # Collected data (weekly archival)
├── start.bat                # Windows one-click launcher
└── README.md
```

## License

This project is for internal network operations use only.
