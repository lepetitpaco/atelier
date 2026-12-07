# Atelier (English)

*Version française complète : [README.md](README.md).*

Atelier is a **100 % local AI assistant** with its own web interface. It runs in **one Docker container** on Windows, Linux or macOS: on an NVIDIA graphics card, on the chip of an Apple Silicon Mac, or even without a graphics card (smaller models, slower answers). Nothing leaves your machine, except the web searches you ask for.

What it does: chat with several answer modes (Auto, Quick, All-round, Reasoning, Code, Code+, Web, Deep research), long-term memory, projects, read-only access to folders you link, web search through a private SearXNG, attachments (paste a screenshot, drag and drop: images, PDF, Word, Excel, text), and a built-in model manager.

## Requirements

Everywhere: **Docker** (Docker Desktop, or Docker Engine on Linux) and `make`. `make setup` does not install Docker: it checks that it's there and tells you what to do otherwise.

**Windows**
- Docker Desktop with the WSL2 backend, and an up-to-date NVIDIA driver if you have an NVIDIA card.
- `make`: in Git Bash, `winget install ezwinports.make` then reopen Git Bash; or in WSL, `sudo apt install make` (with Docker Desktop's WSL integration turned on).
- Enough RAM for WSL for the big models: in `C:\Users\<you>\.wslconfig`, set `memory=40GB` under `[wsl2]`, then `wsl --shutdown` and restart Docker Desktop. `make setup` warns you if it's too low.

**Linux** (Ubuntu, Arch, CachyOS…)
- Docker Engine with the compose plugin (`docker compose version` must work), your user in the `docker` group.
- With an NVIDIA card: the driver, then the **NVIDIA Container Toolkit** so Docker can see the card:
  ```bash
  sudo pacman -S nvidia-container-toolkit      # Arch / CachyOS
  sudo apt install nvidia-container-toolkit    # Ubuntu / Debian (after adding NVIDIA's repository)
  sudo nvidia-ctk runtime configure --runtime=docker
  sudo systemctl restart docker
  ```
  `make check-gpu` checks that Docker sees the card.

**macOS** (Apple Silicon, M1 to M5)
- Docker Desktop.
- **The Ollama app** (ollama.com/download), running. Docker can't use the Mac's graphics chip, so models run in Ollama on the Mac and Atelier (in Docker) connects to it. `make setup` sets this up for you.
- `make` comes with the developer tools (`xcode-select --install`).

**No graphics card**: it works on the processor too. `make setup` notices, allows starting without a GPU, and Atelier suggests smaller models that fit your RAM.

## Install

In the project folder (Git Bash or WSL on Windows, a terminal elsewhere):

```bash
make setup
```

It detects your system, graphics card, its memory and your RAM, fills in `.env` (only empty values: anything you set yourself is kept), builds the image, starts Atelier and opens **http://localhost:3333**.

Everything else happens in the interface. On first launch, Atelier shows **your machine** and the models that suit it, with one button to download them all. The **Settings** page (`/settings`) gathers your machine, the model used by each mode, the model library and the **language** (English or French). The GPU chip at the top right opens a quick glance (graphics memory, loaded models, downloads) with a link to that page.

## Which models for which machine

Atelier picks its models from a fixed, hand-made list (`lib/profiles.ts`), based on your graphics memory and RAM:

- an **everyday model**, the best one that fits **entirely** in graphics memory with a 32k context. It answers most messages;
- **big models** (mixture-of-experts, which may spill into RAM) for thinking, code and deep research, only if the machine can carry them.

Examples: 8 GB NVIDIA card → Qwen 3.5 9B; 12 GB (RTX 4070) → Qwen 3.5 9B + Gemma 4 26B, Qwen 3.6 Coding, Qwen 4; 24 GB (RTX 4090) → Gemma 4 26B every day; 16 GB Mac → Qwen 3.5 9B + Gemma 4 12B; no GPU and 8 GB of RAM → Qwen 3.5 2B. The full table is in [README.md](README.md#profils-matériels--quels-modèles-pour-quelle-machine). There is always at least one model that works.

## Everyday commands

| Command | What it does |
|---|---|
| `make setup` | Detect the machine, fill `.env`, build and start |
| `make up` / `make down` / `make restart` | Start, stop, restart |
| `make logs` | Live logs |
| `make status` | GPU, loaded models, share in graphics memory |
| `make backup` / `make restore FILE=…` | Back up or restore the database |
| `make update` | `git pull` and rebuild |
| `make password-reset` | Forgot the password: removes it |

`make help` lists every command by category (start, see what's going on, models, data, advanced).

## From your phone

Set `ATELIER_BIND=0.0.0.0` in `.env`, run `make restart`, then set a password in **Settings → General**. On the phone (same Wi-Fi): `http://<your-pc-address>:3333`. On Windows, if it doesn't open, allow port 3333 in the firewall (admin PowerShell): `New-NetFirewallRule -DisplayName "Atelier" -Direction Inbound -LocalPort 3333 -Protocol TCP -Action Allow -Profile Private`. Forgot the password: `make password-reset`. Plain http: only on a Wi-Fi you trust.

## Linked folders

To let Atelier read a code or notes folder without uploading anything: list the drives or folders it may reach in `.env` (`ATELIER_MOUNTS=C:\;F:\` on Windows, `ATELIER_MOUNTS=/home/you` on Linux, `/Users/you` on macOS), then `make up`. They are mounted **read-only**. Then link a folder in a conversation (🔗 button) or in a project.

The model only reads what you linked, never the rest of the drive, and sensitive places are always refused (`.ssh`, `.env`, keys, `.git`…).

## Using the models from your editor

The Ollama API is available at `http://localhost:11434`, locally only. In Continue, Cline or OpenCode, choose the "Ollama" provider with that URL.
