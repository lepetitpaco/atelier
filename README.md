# Atelier

A **100 % local** AI assistant with its own web interface. It runs in **a single Docker container** on Windows, Linux or macOS: on an NVIDIA graphics card, on the chip of an Apple Silicon Mac, or even without a graphics card, with smaller models. Nothing leaves your machine except the web searches the model decides to make.

*English · [Français](README.fr.md)*

## Install

**1. Install the prerequisites for your system**: Docker and `make`, plus a few things depending on your machine (see [Prerequisites](#prerequisites) just below).

**2. Get Atelier and start it** (Git Bash or WSL on Windows, a terminal elsewhere):

```bash
git clone https://github.com/lepetitpaco/atelier.git
cd atelier
make setup
```

`make setup` detects your machine, configures everything, builds and starts Atelier, then opens **http://localhost:3333**. If something is missing, it stops and tells you exactly what to do; fix it and run `make setup` again.

**3. Download the models**: on first launch, Atelier shows the models that suit your machine. Click **Download everything** (a few GB to a few dozen GB) and wait. Done: everything else is set in the interface.

You never need to edit `.env` for normal use.

### Prerequisites

| System | What to install yourself |
|---|---|
| **Windows** | **Docker Desktop** (WSL2 backend) · an **up-to-date NVIDIA driver** if you have an NVIDIA card · `make`: in **Git Bash**, `winget install ezwinports.make` then reopen Git Bash (or in **WSL**, `sudo apt install make`) |
| **Linux** (Ubuntu, Arch, CachyOS…) | **Docker Engine** with the compose plugin, your user in the `docker` group · `make` · with an NVIDIA card: the driver and the **NVIDIA Container Toolkit** (below) |
| **macOS** (Apple Silicon, M1 to M5) | **Docker Desktop** · the **Ollama app** ([ollama.com/download](https://ollama.com/download)), open · `make` (`xcode-select --install`) |
| **No graphics card** | Just Docker and `make`: Atelier runs on the processor with smaller models (slower answers). |

`make setup` doesn't install any of these: it checks they are there.

<details>
<summary><b>Windows: more memory for the big models</b></summary>

By default WSL gets half your RAM; `make setup` warns you if that's too little for the recommended models. Create `C:\Users\<you>\.wslconfig`:

```ini
[wsl2]
memory=40GB

[experimental]
autoMemoryReclaim=gradual
```

then run `wsl --shutdown` and restart Docker Desktop. `autoMemoryReclaim` gives memory WSL no longer uses back to Windows.
</details>

<details>
<summary><b>Linux: let Docker see the NVIDIA card</b></summary>

```bash
# Arch / CachyOS
sudo pacman -S nvidia-container-toolkit
# Ubuntu / Debian (after adding NVIDIA's repository, see the Container Toolkit docs)
sudo apt install nvidia-container-toolkit
# then, everywhere:
sudo nvidia-ctk runtime configure --runtime=docker
sudo systemctl restart docker
```

`make check-gpu` checks that Docker sees the card.
</details>

<details>
<summary><b>macOS: why the Ollama app</b></summary>

Docker can't use the Mac's graphics chip, so the models run in the Ollama app on the Mac and Atelier (in Docker) connects to it. `make setup` sets this up for you.
</details>

## From your phone

Atelier only answers on the machine itself by default.

1. Run `make network-open`: it opens the interface to your local network, restarts and prints the address to use (`make network-close` goes back to this machine only).
2. Optional: in **Settings → General**, set a password; each device asks for it once a year. Without one, anyone on your Wi-Fi can open Atelier.
3. On the phone (same Wi-Fi): open the address `make network-open` printed, e.g. `http://192.168.x.x:3333`.

On Windows, if the page doesn't open, allow the port in the firewall (PowerShell as administrator):
`New-NetFirewallRule -DisplayName "Atelier" -Direction Inbound -LocalPort 3333 -Protocol TCP -Action Allow -Profile Private`

Forgot the password: `make password-reset` removes it.

## What Atelier does

- **Streaming chat** with markdown, code highlighting and copy buttons.
- **Answers keep running in the background**: switching conversations, reloading or closing the page doesn't stop an answer; come back and it's still going. Only Stop stops it.
- **Queue**: what you type during an answer waits and goes out as one message at the end; Ctrl+Enter stops the answer and restarts with everything.
- **Answer modes**: Auto · Quick · All-round · Reasoning · Code · Code+ · Web · Deep research. Each mode has its own model and settings.
- **Auto mode** (default): picks the mode for each message (simple rules first, otherwise the model already loaded decides). It avoids switching models for no reason (3 to 20 s to load) and never steps down to a weaker model in the middle of a conversation. Deep research is only suggested, never picked on its own. The choice and its reason are shown on the answer.
- **Tools** the model can use:
  - web search (local SearXNG, DuckDuckGo as a fallback);
  - reading web pages;
  - searching past conversations;
  - memory.
- **Long-term memory** stored in the database: lasting facts, global or per project, found by meaning for each message. It doesn't depend on the model in use.
- **Projects** (like Claude Projects): custom instructions, reference files, their own memory and grouped conversations.
- **Linked folders and files**: give a conversation or a project a path on your machine. It is read in place, never copied or changed; the model can list, read and search it.
- **Working memory**: each conversation has a notepad (goal, decisions, facts, open questions), updated after each answer and sent to the model; visible from the context gauge.
- **Reading notes and scout**: when an answer reads many files, the oldest ones are replaced by notes (at most 6 reads per step). For an overview of a linked folder, the small model explores and takes notes first, then the big model starts from those notes (measured: 1 min 36 instead of 3 min 22, context at 15 % instead of 83 %).
- **Context and compaction**: a gauge shows how much of the window is used. Above 75 %, older messages are summarised in the database. They stay on screen, but the model only sees the summary and what follows.
- **Search across all history**, full text and by meaning at once.
- **Attachments**: paste a screenshot (Ctrl+V), drag and drop, or use the paperclip. Images (seen by models that can see images; otherwise Atelier offers a mode that can), PDF (text, or pages as images if scanned), Word, Excel, text and code. Everything is read on your machine.
- **Built-in model manager**:
  - one-click download with a progress bar;
  - "100 % GPU" or "GPU + RAM" indicator;
  - choice of the model for each mode.
- **No silent fallback to the CPU**: with an NVIDIA card, the container refuses to start if it can't see it, and preloads the everyday model into graphics memory. The interface warns if a model ends up on the CPU. Without an NVIDIA card (Mac, CPU only), `make setup` allows it, explicitly.
- **Interface in English or French**, chosen in Settings (by default, your browser's language).
- **Settings** (`/settings`): your machine, the model for each mode, the model library, the language (English or French) and the password. The GPU chip at the top right opens a quick look (graphics memory, loaded models, downloads).

## Commands

`make help` lists them by category. The most useful:

| Category | Command | What it does |
|---|---|---|
| Start | `make setup` | First install: detects the machine, fills in `.env`, builds and starts |
| | `make up` / `make down` / `make restart` | Start, stop, restart (conversations and models are kept) |
| | `make open` | Opens the interface |
| | `make update` | Gets the latest version and rebuilds |
| | `make network-open` / `make network-close` | Opens Atelier to your local network (phone), or back to this machine only |
| See what's going on | `make status` | Graphics card, loaded models, share in graphics memory |
| | `make logs` | Live log |
| | `make models` | Installed and loaded models |
| | `make usage` | Usage summary (modes, speeds, alerts) |
| Models | `make pack` / `make pull MODEL=…` / `make rm-model MODEL=…` | Same as Settings → Models, from the command line |
| | `make warmup` | Preloads the everyday model |
| Data | `make backup` / `make restore FILE=…` | Back up or restore the database |
| | `make password-reset` | Forgot the password: removes it |
| | `make reindex` | Rebuilds the index (after changing `EMBED_MODEL`) |
| Advanced | `make check-gpu`, `make rebuild`, `make shell`, `make db`… | See `make help` |
| | `make clean` | Frees the space of old images (also done after each build; never conversations or models) |

On purpose, there is no command that wipes everything.

## Configuration (`.env`)

| Variable | Default | Role |
|---|---|---|
| `ATELIER_PORT` | `3333` | Interface port |
| `ATELIER_BIND` | `127.0.0.1` | `0.0.0.0` opens the interface to your local network (see "From your phone"). Ollama stays limited to the machine |
| `OLLAMA_PORT` | `11434` | Ollama API exposed to the machine (VS Code, Continue, OpenCode…) |
| `ATELIER_REQUIRE_GPU` | `true` | Refuses to start without an NVIDIA GPU (`make setup` sets it to `false` on a machine without an NVIDIA card) |
| `WARMUP_MODEL` | *(everyday model)* | Model preloaded at startup. Empty = the everyday model of the hardware profile. A message for another model cancels the preload |
| `EMBED_MODEL` | `embeddinggemma` | Embeddings model |
| `SEARXNG_URL` | *(empty)* | Empty = the compose's SearXNG; otherwise the URL of another SearXNG (json format enabled). DuckDuckGo stays the fallback |
| `SEARXNG_SECRET` | *(generated)* | Key of the compose's SearXNG, created by `make init` / `make up` |
| `CONTEXT_TOKENS` | `32768` | Context window sent to the model |
| `AUTO_COMPACT_PERCENT` | `75` | Automatic compaction threshold |
| `OLLAMA_KEEP_ALIVE` | `60m` | How long a model stays in graphics memory |
| `AUTO_MEMORY` | `true` | Automatic extraction of lasting facts |
| `ATELIER_MOUNTS` | *(empty)* | Drives or folders linked paths can reach, separated by `;` (e.g. `C:\;D:\`, or `/home/me` on Linux and macOS), mounted read-only |
| `ATELIER_HOST_OS` | *(detected)* | `windows`, `linux` or `macos`: used to convert linked paths |
| `ATELIER_GPU` | *(detected)* | `nvidia`, `apple` or `none` |
| `ATELIER_HW_GPU_NAME`, `ATELIER_HW_VRAM_MB`, `ATELIER_HW_RAM_MB` | *(detected)* | Card name, graphics memory and RAM, in MB. On a Mac the container can't see the machine: these values pick the models |
| `ATELIER_OLLAMA` | *(empty)* | `external` = use the machine's Ollama instead of the container's (Mac) |
| `ATELIER_OLLAMA_URL` | *(empty)* | Address of that Ollama, e.g. `http://host.docker.internal:11434` |

*Detected* values are written by `make setup`. If a detection is wrong, fix it and run `make restart`.

The base system prompt is in `config/system.md`. It is mounted read-only and read again for each message: you can edit it, then run `make restart`.

## Linked folders and files

To let Atelier read a code or notes folder without uploading anything:

1. In `.env`, list the drives it may reach: `ATELIER_MOUNTS=C:\;D:\`, then `make up`. They are mounted **read-only** under `/host` (`D:\projects` → `/host/d/projects`). Docker fixes mounts when the container starts: mounting whole drives saves a restart for each new path.
2. In a conversation: the 🔗 button next to the paperclip, paste a path (`D:\projects\myapp`). In a project: the "Linked folders and files" section of its panel, valid for all its conversations.

The model then gets three tools, `list_files`, `read_file` (with line numbers) and `search_files`, plus the relevant passages for each message. Linked folders are indexed in the background; only changed files are read again.

Guardrails:
- the model reads **only what is linked**, never the rest of the mounted drives (symlinks and `..` are checked);
- sensitive locations are **always refused**, even inside a linked folder: `.ssh`, `.gnupg`, `.aws`, `AppData`, `.git`, `.env` (except `.env.example`), keys (`*.pem`, `id_rsa`…), `.npmrc`, `.netrc`… The model also has the web: a booby-trapped page could ask it to read a key and send it in a search;
- ignored: `node_modules`, `.git`, `dist`, `build`, binaries, files over 1 MB, and whatever the linked folder's `.gitignore` lists;
- no whole drive: at least one folder is needed (`D:\projects`, not `D:\`).

Virtual drives (Google Drive) show up empty in Docker.

## Models picked for an RTX 4070 Super (12 GB, automatic profile)

A model that fits **entirely in graphics memory** (weights + context cache) is the fastest. Beyond that, Ollama splits the model between the GPU and RAM. MoE models (only a small part works on each token) stay fast anyway: a 26B MoE runs almost as fast as a regular 12B.

Speeds measured on that machine (32k context, December 2026):

| Mode | Model | Size | Where | Generation |
|---|---|---|---|---|
| Auto | *(picks one of the modes below)* | — | — | — |
| Quick | `qwen3.5:9b` | 6.6 GB | 100 % GPU | ~73 tokens/s |
| All-round | `qwen3.5:9b` | 6.6 GB | 100 % GPU | ~73 tokens/s |
| Code | `qwen3.5:9b`, temperature 0.2 | 6.6 GB | 100 % GPU | ~73 tokens/s |
| Web | `qwen3.5:9b`, always searches before answering | 6.6 GB | 100 % GPU | ~73 tokens/s |
| Reasoning | `gemma4:26b-a4b-it-qat` (MoE, 4B active) + thinking | 16 GB | GPU + RAM | ~49 tokens/s |
| Code+ | `qwen3.6:35b-a3b-coding` (MoE, 3B active) | 23 GB | GPU + RAM | ~48 tokens/s |
| Deep research | `qwen4:35b-a3b` (MoE, 3B active) + thinking, up to 18 tool steps | 37 GB | mostly RAM | ~23 tokens/s |
| Embeddings | `embeddinggemma` (300M) | 0.6 GB | 100 % GPU | — |

Switching modes loads another model: from 5 s (small ones) to 15–20 s (big ones) the first time. All are free (Apache 2.0 or Gemma license).

## Hardware profiles: which models for which machine

At startup, Atelier measures the machine (graphics memory with `nvidia-smi`, RAM as seen by Docker; on a Mac, the values written by `make setup`) and picks its models from a fixed, hand-made list (`lib/profiles.ts`):

- **everyday model**: the best one that fits **entirely** in graphics memory with 32k of context and the embeddings. It serves Quick, All-round, Code, Web, the scout and Auto's routing;
- **big models** (MoE, which may spill into RAM): one for reasoning, one for code, one for deep research, only if the machine can carry them.

| Setup | Examples | Everyday | Reasoning | Code (big) | Long research |
|---|---|---|---|---|---|
| NVIDIA 6 GB | RTX 2060, 3050, 4050 laptop | Qwen 3.5 4B | Gemma 4 26B* | Qwen 3.6 Coding* | Qwen 4* |
| NVIDIA 8 GB | RTX 3060 Ti, 3070, 4060, 5060 | Qwen 3.5 9B (16k) | Gemma 4 26B* | Qwen 3.6 Coding* | Qwen 4* |
| NVIDIA 12 GB | RTX 3060 12 GB, 3080, 4070 (Super), 5070 | Qwen 3.5 9B | Gemma 4 26B | Qwen 3.6 Coding | Qwen 4* |
| NVIDIA 16 GB | RTX 4060 Ti 16 GB, 4070 Ti Super, 4080, 5070 Ti, 5080 | Gemma 4 12B | gpt-oss 20B | Qwen 3.6 Coding | Qwen 4* |
| NVIDIA 24 GB | RTX 3090, 4090 | Gemma 4 26B | Qwen 3.8 27B | Qwen 3.6 Coding | Qwen 4 |
| NVIDIA 32 GB | RTX 5090 | Gemma 4 26B | Qwen 3.8 27B | Qwen 3.6 Coding | Qwen 4 |
| Mac 8 GB | MacBook Air M1–M3 | Qwen 3.5 4B | — | — | — |
| Mac 16–18 GB | M3/M4/M5, M3 Pro 18 GB | Qwen 3.5 9B | Gemma 4 12B | — | — |
| Mac 24 GB | M3/M4/M5, M4 Pro 24 GB | Qwen 3.5 9B | gpt-oss 20B | Devstral Small 2 | — |
| Mac 32–36 GB | M4/M5 32 GB, M3/M4 Max 36 GB | Qwen 3.5 9B | Gemma 4 26B | Qwen 3.6 Coding | — |
| Mac 48 GB | M4 Pro / M5 Pro 48 GB | Gemma 4 26B | Qwen 3.8 27B | Qwen 3.6 Coding | — |
| Mac 64 GB+ | M3/M4/M5 Max, Mac Studio | Gemma 4 26B | Qwen 3.8 27B | Qwen 3.6 Coding | Qwen 4 |
| No GPU < 16 GB | laptop | Qwen 3.5 2B | — | — | — |
| No GPU 16–48 GB | desktop | Qwen 3.5 4B | Gemma 4 26B | Qwen 3.6 Coding | — |
| No GPU 48 GB+ | server | Qwen 3.5 4B | Gemma 4 26B | Qwen 3.6 Coding | Qwen 4 |

\* only if there is enough RAM (the model spills from the graphics card into RAM; Qwen 4 needs ~40 GB). A mode without a big model uses the everyday model. There is always at least one model (fallback: Qwen 3.5 0.8B).

Models and sizes checked on the Ollama registry, capabilities read on [ollama.com/library](https://ollama.com/library) (December 2026). In Settings → Your machine, you can **pick another setup**: it is then computed for a typical machine of that tier. Setups of the same machine family come first; a setup from another family (Mac on an NVIDIA PC…) shows a warning and a button to go back to the recommended one.

The profile is shown in Settings → Your machine, with a button to download all its models. In Settings → Models, each model carries a label for your machine: *fits your card*, *spills into RAM, slower* (MoE), *spills, very slow* (dense) or *too big*. The Models tab shows what is used (and by which modes), what is missing, and what is installed but unused, with the space you'd free by deleting it. The indexing model (EmbeddingGemma, for memory and linked folders) isn't listed there: it lives in Your machine, always needed. Other models are folded under "Try other models", which by default only shows real alternatives for your machine. Each model says which modes it's suggested for and which machine it's made for, with a warning if it would run badly on yours: these are recommendations, the choice stays yours (Modes tab: recommended, also suggested, others). On top of the per-machine setups, the list offers MiMo v2.6 9B, GLM 4.7 Flash, Inkling 2 mini and Nemotron 3.5 Lightning as options (added in December 2026, not measured here yet). A model you pick by hand for a mode always wins. Speeds are only measured on an RTX 4070 Super; the other tiers are estimates.

## Shortcuts

- `Ctrl K`: search history
- `Ctrl Shift O`: new conversation
- `Ctrl 1…8`: switch mode (`Ctrl 1` = Auto)
- `Enter`: send · `Shift Enter`: new line
- During an answer: `Enter` queues the message (it goes out at the end, with the others) · `Ctrl Enter` (or `Enter` on an empty field) stops the answer and restarts with everything
- Drag and drop or paste text/code files: they are attached to the message

## Using the models from your editor

The Ollama API is exposed on `http://localhost:11434`, locally only. In Continue, Cline or OpenCode, pick the "Ollama" provider with that URL. Models downloaded in Atelier are available there right away.

## Architecture

```
┌──────────────── container "atelier" ──────────────────┐
│  Ollama (CUDA)  ◄──  Next.js 16 (interface + API)     │
│     :11434            :3000                           │
│                        │                              │
│                        └── SQLite /data/atelier.db    │
│                            (conversations, messages,  │
│                             memory, projects, files,  │
│                             embeddings, settings)     │
└───────────────────────┬───────────────────────────────┘
   volumes: atelier_data (/data) · atelier_models (/root/.ollama)
                           │ web search (internal network)
┌──── container "atelier-searxng" ──────┐
│  SearXNG :8080 (no published port)    │  → Google, Bing, Brave, Startpage…
└───────────────────────────────────────┘
```

Ollama and the interface are started by `docker/entrypoint.sh`. If either one stops, the container stops and Docker restarts it.

SearXNG is the only extra service, and only for web search: on its own, DuckDuckGo blocks automated searches from the second one (measured: 1 search out of 20 succeeded, against 20 out of 20 through SearXNG). Only Atelier can reach it. Its secret key is generated in `.env` by `make init` or `make up`. Wikipedia and Wikidata are disabled until `general.contact_url` is set in `docker/searxng/settings.yml` (Wikimedia requires it).

## Development

```bash
npm install
npm test                                    # tests of the pure functions
node test/fake-ollama.mjs 11555 &           # fake Ollama, no GPU needed
OLLAMA_URL=http://127.0.0.1:11555 ATELIER_DATA_DIR=.data npm run dev
```

## Security

- Everything listens on `127.0.0.1` only, except the interface if you open it to your local network (`ATELIER_BIND`): it is then protected by the password (scrypt hash in the database, never the password itself; httpOnly cookie session, invalidated when the password changes; failed attempts slowed down). The local network isn't encrypted (http): keep it to a Wi-Fi you trust.
- `fetch_url` refuses private and local addresses (anti-SSRF, redirects checked again).
- Data only leaves the machine for the web searches the model decides to make.
- Linked drives are mounted read-only; the model only reads linked paths, never sensitive files (see "Linked folders and files").
