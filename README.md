# Claude Usage: a tiny desktop pet for Claude

A small pixel pet that lives on your Mac desktop. It runs on your Claude usage and keeps you company while you work, with modes for focus, play and co-working.

> **Presentation:** [Claude Usage in 6 slides →](https://claude.ai/artifact/B3Pp7Z27KBNjXBD1XsCa2v)

![The pet waking up, coming when called, playing hide and seek, eating a file and focusing beside you](docs/preview.gif)


https://github.com/user-attachments/assets/c559439e-831b-4089-9177-d3c4002fcd10

New in 1.4: [watch the trailer](https://github.com/yinuochenone/claude-desktop-pet/releases/download/v1.4/claude-usage-trailer.mp4) (56 seconds, download). Hold the pet, drag to a slice, let go.

## Install (1 minute)

Paste this into Terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/yinuochenone/claude-desktop-pet/main/install.sh | bash
```

Then look for **✦** in your menu bar. Your pet is asleep in its bed in a corner of the screen.

**You need:** macOS 13 or newer (Apple Silicon or Intel). To see your usage numbers, you also need [Claude Code](https://docs.claude.com/en/docs/claude-code) installed and signed in. The pet works without it, but it won't know how much usage you have left.

<details>
<summary>Other ways to install</summary>

**Download the app**

1. Download `Claude-Usage.zip` from [Releases](https://github.com/yinuochenone/claude-desktop-pet/releases/latest).
2. Unzip it and drag **Claude Usage** into Applications.
3. Open it. macOS says it can't check the app for malware, because the app isn't notarized by Apple.
4. Go to **System Settings → Privacy & Security**, scroll down, and click **Open Anyway**.

**Build from source** (needs Apple's command line tools: `xcode-select --install`)

```bash
git clone https://github.com/yinuochenone/claude-desktop-pet.git
cd claude-desktop-pet
./build.sh
```

</details>

## What it does

| | |
|---|---|
| **Sleeps in a tiny bed** | Move your mouse and it wakes up. It stays up while you're around, and goes back to bed a few minutes after you stop. |
| **Comes when called** | Press **⌃⌥P**. |
| **Explores** | It walks along windows, peeks into folders you open, and hops along your Dock. |
| **Plays hide and seek** | It hides behind windows. Hover over its hiding spot to find it. |
| **Hold it** | Press and hold it for half a second: a pie menu pops up round its head, like Blender's. Drag toward a slice and let go to pick it (or let go on the pet, then click one). The rim shows how much Claude usage you have left. A quick click gets hearts. |
| **Shake it** | Pick it up and shake. Gently. |
| **Eats your trash** | Drag a file onto it. It opens wide and eats it. The file goes to the Trash, never deleted. |
| **Runs on your usage** | The less Claude usage you have left, the sleepier it gets. |
| **Focus mode** | 60 minutes at its desk beside you. Then it stands up and stretches with you for a 5-minute break, and you both go back to work. (**⌃⌥F** starts a quick 25-minute session.) |
| **Play mode** | "Catch me": a 20-second mini game. It hops around; tap it as many times as you can. |
| **Co-work mode** | A body double. It works at its desk beside you, and if you drift away for a while it checks in: "still with me?" |
| **Notices you** | It naps when you step away, greets you when you're back, says good morning, and reminds you to sleep after 11pm. |

**Menu bar ✦:** focus sessions, demo timing (modes run in seconds instead of minutes, for showing it off), call or hide the pet (**⌃⌥H**), theme, opacity, always on top, ghost mode (click-through), and Quit.

## Permissions it may ask for

- **Finder:** to find folders on your desktop to hide behind, and to move files it eats to the Trash.
- **Keychain:** to read Claude Code's login so it can fetch your usage. If macOS asks, click **Always Allow**.
- **Accessibility (optional):** so it can hop on your exact Dock icons.

## Privacy

- Your Claude login is only ever sent to `api.anthropic.com`, to fetch your usage limits.
- It reads token counts from Claude Code's local history (`~/.claude/projects`) on your Mac. That never leaves your Mac.
- It notes which app is in front every few seconds and keeps only the last 20 minutes, in memory. That never leaves your Mac either.
- No analytics, no tracking, no other servers.

## Uninstall

Click **✦ → Quit**, then drag **Claude Usage** from `~/Applications` to the Trash.

---

A fan project. Not affiliated with or endorsed by Anthropic.
