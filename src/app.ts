// Main controller: lanes of project cards, shortcuts, session state, persistence.
import { getVersion } from "@tauri-apps/api/app";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import {
  api,
  type AgentInfo,
  type CardMode,
  type ClaudeAccount,
  type CoffeeLevel,
  type CoffeeStatus,
  type Conversation,
  type DockerOverview,
  type DockerTile,
  type UploadTile,
  type GithubRepo,
  type Layout,
  type Project,
  type PtyExit,
  type SessionState,
  type FanInfo,
  type ThermalStatus,
  type Usage,
} from "./api";
import { detectLanguage, isLanguage, setLanguage, t, type Language } from "./i18n";
import { actionFor, hints, keysIn, keyText, setCustomKeys, setSuperKeys, superKeyEvent, type Action, type SuperKey } from "./keys";
import { PLATFORM, shortcut } from "./platform";
import { setCurrentPanel, Side, type Panel } from "./side";
import { FilesWindowPanel, switchPanel } from "./files-window-panel";
import { GitWindowLink } from "./git-window";
import type { FilesSettings } from "./files-link";
import * as L from "./lanes";
import { label, mark, sizable, splitLine, watchDrag, type Box } from "./drag";
import { Palette } from "./palette";
import { pickColor, PROJECT_COLORS, projectColor } from "./projects";
import { checkProgress, checkText, confirmRemoval, removalProgress, removalText, RemovalQueue, WorktreeStore, type CheckStep, type RemoveItem } from "./worktrees";
import { ProjectOpens } from "./project-opens";
import { ProjectSizes } from "./project-size";

/** A worktree check shorter than this shows no card: it would only flash. */
const CHECK_CARD_MS = 300;
import { agentLabel, background, Endings, keyOf, nextInstance, parseKey, sessionsLabel, type Place } from "./sessions";
import { dropped } from "./address";
import { DEFAULT_HOTKEY, hotkeyLabel } from "./hotkey";
import { repoName } from "./github";
import { Settings, type SettingsContext } from "./settings";
import { applyTheme, terminalTheme, themeById } from "./themes";
import { advance, pressing, see, tick, timeHtml, type Shown } from "./tile-state";
import {
  DEFAULT_FONT_SIZE,
  displayState,
  escapeHtml,
  setTerminalFontSize,
  setTerminalTheme,
  Tile,
  type TileAction,
  type TileState,
  runningMark,
} from "./tile";
import { backgroundBox, choiceBox, confirmBox, newProjectBox, pickBox, progressToast, toast, toggleNoticeHistory, type BackgroundRow, type ProgressCard } from "./ui";
import { bellHtml, notices } from "./notices";
import { conversationBox } from "./conversationbox";
import { setPromptAiOn, type PromptAiStatus } from "./prompt-pill";
import { setSaved, syncTile } from "./saved";
import { NameTopics, nameAsk } from "./name-suggest";
import { usageHtml } from "./usage";
import { UsagePopover } from "./usage-popover";
import { CpuPopover } from "./cpu-popover";
import { DockerPanel } from "./docker-panel";
import { UploadPanel } from "./upload-panel";
import { blockedDeploy, findDockerSession } from "./docker-view";
import { seedText } from "./find-view";
import { setSearchInTmux } from "./term-search";
import { blockedUpload, closePlan, findUploadSession, openPlan, quitPlan } from "./upload-view";
import {
  DEFAULT_EMERGENCY,
  DEFAULT_FAN_MARGIN,
  DEFAULT_FAN_WAIT,
  DEFAULT_LIMIT,
  DEFAULT_STEPS,
  thermalHtml,
  thermalToast,
} from "./thermal";
import { brandHtml, browserHtml, coffeeHtml, dockerHtml, filesHtml, gitHtml, settingsHtml, uploadHtml } from "./topbar";
import { UpdateChecker, type UpdateOutcome } from "./updates";
import { accountById, accountColor, accountFor, hasAccounts } from "./accounts";
import { applyTileIconScale, applyUiScale, tileIconScale, uiScale } from "./ui-scale";

const POLL_MS = 3000;
/** The last new version a notice announced: each one once, also after a restart. */
const ANNOUNCED_KEY = "desk.updateAnnounced";
const USAGE_MS = 30_000;
/** Room of a shell or ⌘U command in its card, next to an agent's 1. */
const AUX_SIZE = 0.4;
/** A card one under another shows its sessions as tabs below this height per session (px). */
const TIGHT_PX = 100;
/** Within this distance of a lane's side, a dragged card makes a new lane (px). */
const EDGE_PX = 40;
const MAX_LANES = 8;
/** Closed tiles ⌘⇧T can still reopen. */
const CLOSED_KEPT = 20;
/** Sessions ending within this of each other end together (a restart): see Endings. */
const ENDING_MS = 3000;

export class App {
  private layout!: Layout;
  private home = "";
  /** layout.json where Rust keeps it (Options' footer). */
  private layoutPath = "";
  private projectsDir = "";
  private tiles = new Map<string, Tile>(); // by session key (see sessions.ts)
  private hook = new Map<string, SessionState>(); // by tmux slug
  private nameTopics = new NameTopics();
  /** What each session's tile says of its state, by tmux slug (tile-state.ts). */
  private shown = new Map<string, Shown>();
  private running = new Set<string>(); // session keys with a tmux session
  private agents: AgentInfo[] = [];
  private projectCache: Promise<Project[]> | null = null;
  /** What the palette knows about git worktrees, kept between its openings. */
  /** The card of a worktree check; it comes only when the check lasts (CHECK_CARD_MS). */
  private checkCard: ProgressCard | null = null;
  private checkStep: CheckStep | null = null;
  private checkTimer: ReturnType<typeof setTimeout> | undefined;
  private worktrees = new WorktreeStore({
    states: (paths) => api.worktreeStates(paths),
    size: (path) => api.worktreeSize(path),
    progress: (step) => this.showCheck(step),
  });
  /** Project sizes for the palette, kept in localStorage between starts. */
  private projectSizes = new ProjectSizes({ size: (path, skip) => api.projectSize(path, skip) }, localStorage);
  /** The card that says which worktree is being removed; null when none is. */
  private removalCard: ProgressCard | null = null;
  /** Worktrees are removed in the background, so ⌘P stays usable while git deletes gigabytes. */
  private removals = new RemovalQueue({
    remove: (path, expectMerged, changes, shown) => api.worktreeRemove(path, expectMerged, changes, shown),
    removed: (path) => {
      this.forgetProject(path);
      this.worktrees.forget(path);
      this.palette.dropProject(path);
    },
    progress: (step) => {
      if (step) {
        if (this.removalCard) this.removalCard.update(removalText(step), removalProgress(step));
        else this.removalCard = progressToast(removalText(step), removalProgress(step));
        return;
      }
      this.removalCard?.done();
      this.removalCard = null;
      void this.palette.reload();
    },
    toast: (message, error, retry) =>
      toast(message, {
        kind: error ? "error" : "ok",
        topic: "projects",
        action: retry ? { label: t("palette.wtShowChanges"), run: () => void this.askToRemoveAgain(retry) } : undefined,
      }),
  });
  private active: string | null = null;
  private opening = new Map<string, Promise<void>>();
  /** Tiles closed with ⌘Q or ✕, newest last, for ⌘⇧T: key and the Claude conversation in it. */
  private closed: { key: string; sessionId: string | null }[] = [];
  /** No tmux: sessions end when desk quits. */
  private tmuxMissing = false;
  /** Tiles about to open a conversation again (⌘S): key → Claude session id. */
  private resuming = new Map<string, string>();
  /** Tiles confirmed with a click, about to start: a deploy in the Docker panel or a file
   *  sent in the Upload panel. The only way a `compose up` or an rsync session starts
   *  (see blockedDeploy, blockedUpload); only openDockerTileNow and openUploadTile add to it. */
  private confirmedStarts = new Set<string>();
  /** Upload tiles whose ✕ is asking whether to stop rsync: a second ✕ or ⌘Q is ignored meanwhile. */
  private closingUploads = new Set<string>();
  /** Logs/shell tiles being opened (host|target|kind): a fast second click is ignored until the first lands. */
  private openingDocker = new Set<string>();
  private earlyExits = new Map<number, string>(); // pty-exit that arrived before attach returned
  /** Tiles kept in the saved layout though not open: they failed to open at startup or their session ended with others (see Endings). */
  private missing: Place[] = [];
  private endings = new Endings(ENDING_MS);
  private creatingProject = false;
  /** GitHub repos for the new project dialog, fetched at most every few minutes. */
  private githubRepos: { at: number; list: Promise<GithubRepo[]> } | null = null;
  /** One card per project in the grid; its sessions' tiles sit inside. */
  private cards = new Map<string, HTMLElement>();
  private laneEls: HTMLElement[] = [];
  /** Cards showing one session at a time now: set to tabs, or too low for their sessions. */
  private tabbed = new Map<string, string[]>();
  /** Folder of ⌘R conversations (they run there, but sit in a project's card). */
  private chatPath = "";
  /** The card a session belongs to: its project, or for a conversation the card it was opened in. */
  private projectOf = (key: string): string => this.layout.cards[key] ?? parseKey(key).path;
  private usage: Usage[] = [];
  /** A newer desk release (a chip in the top bar, a line in Options), asked for every half hour (updates.ts). */
  private updater = new UpdateChecker({
    ask: () => api.updateCheck(),
    now: () => Date.now(),
    load: () => {
      try {
        return localStorage.getItem(ANNOUNCED_KEY);
      } catch {
        return null;
      }
    },
    save: (version) => {
      try {
        localStorage.setItem(ANNOUNCED_KEY, version);
      } catch {
        // announced again after a restart
      }
    },
    changed: () => {
      this.renderChrome();
      if (this.settings.isOpen) this.settings.showUpdate();
    },
  });
  private usageAt = 0;
  private coffee: CoffeeStatus = { level: "off", helperInstalled: false, sleepDisabled: false, stoppedBecause: null };
  /** Can desk drive the fans here (Options); null until known. */
  private fanInfo: FanInfo | null = null;
  /** CPU temperature in the top bar (thermal.ts); null until the first reading. */
  private thermal: ThermalStatus | null = null;
  private fullscreen: string | null = null;
  private locked = false;
  /** Docked at the top of the screen (⌘`, dropdown.rs). */
  private docked = false;
  /** This desk's version, next to its name in the top bar; null until asked. */
  private version: string | null = null;
  private lockEl: HTMLElement | null = null;

  private grid: HTMLElement;
  /** The files panel desk drives: `sidePanel`, or `filesWindow` (Options: in its own window). */
  private side: Panel;
  /** The panel at the side, kept while the files window has it (switching back reuses it). */
  private sidePanel: Side;
  /** The stand-in that talks to the files window; null while the panel is at the side. */
  private filesWindow: FilesWindowPanel | null = null;
  /** The main window's end of the git window. */
  private gitWindow = new GitWindowLink({
    project: () => this.activeProject(),
    settings: () => this.filesSettings(),
    busy: (project) => [...this.tiles.values()].some((t) => t.path === project && t.state === "working"),
    changed: () => void this.poll(),
    runInTerminal: (project, command) => void this.runCommandInProject(project, command),
    stateChanged: () => this.renderChrome(), // the branch button's pressed state
  });
  /** A mode switch is under way (it may wait for a save). */
  private switchingPanel = false;
  /** With the side panel open: the other sessions as mini cards, left of the active one. */
  private rail: HTMLElement;
  private top: HTMLElement;
  /** Above a fullscreen tile: the open sessions and their ⌘1–9, or the projects and the shown one's sessions. */
  private strip: HTMLElement;
  /** Tabs of the strip dimmed while one is dragged (session keys or projects); null: no drag. */
  private stripDrag: Set<string> | null = null;
  /** The session last active in each project: where a project's tab in the strip goes. */
  private lastIn = new Map<string, string>();
  private footer: HTMLElement;
  private palette: Palette;
  private settings: Settings;
  /** Details of a usage chip (usage-popover.ts), outside .top: renderChrome rewrites the bar. */
  private usagePopover: UsagePopover;
  /** The temperature chip's panel (cpu-popover.ts). */
  private cpuPopover: CpuPopover;
  private dockerPanel: DockerPanel;
  private uploadPanel: UploadPanel;
  /** The servers as the panel last saw them (to find a container's compose project). */
  private dockerLast: DockerOverview | null = null;

  constructor(root: HTMLElement) {
    document.documentElement.dataset.platform = PLATFORM; // CSS: room for the macOS traffic lights
    root.innerHTML = `
      <div class="top" data-tauri-drag-region></div>
      <div class="middle"><aside class="rail" hidden></aside><div class="stage"><nav class="strip" hidden></nav><main class="grid"></main></div></div>
      <footer class="bottom"></footer>`;
    this.top = root.querySelector(".top")!;
    this.grid = root.querySelector(".grid")!;
    this.usagePopover = new UsagePopover(root, {
      usage: () => this.usage,
      layout: () => this.layout,
      sessions: (statuses) =>
        statuses.flatMap((status) => {
          const tile = [...this.tiles.values()].find((t) => t.agent === "claude" && t.slug === status.slug);
          if (!tile) return [];
          const s = tile.summary();
          const state = tile.state === "working" || tile.state === "waiting" ? tile.state : "idle";
          return [{ slug: status.slug, key: tile.key, name: s.label ? `${s.name} · ${s.label}` : s.name, state, status }];
        }),
      details: (agent, account, share) => api.usageDetails(agent, account, share),
      models: (agent, account, from, to) => api.usageModels(agent, account, from, to),
      focus: (key) => this.setActive(key, true),
      title: (u) => {
        const a = u.account ? this.layout.claudeAccounts.find((x) => x.id === u.account) : undefined;
        if (!a) return escapeHtml(t("usage.title", { agent: u.agent }));
        return `<i class="acct" style="background:${accountColor(this.layout, a.id)}"></i>${escapeHtml(t("usage.title", { agent: a.name }))}`;
      },
    });
    this.cpuPopover = new CpuPopover(root, {
      status: () => this.thermal,
      colors: () => this.layout.thermalColors,
      hidden: () => this.layout.cpuHidden,
      details: (processes) => api.cpuDetails(processes),
      focus: (key) => {
        if (this.settings.isOpen) this.settings.close();
        void this.openTile(key);
      },
      options: () => {
        if (!this.settings.isOpen) void this.settings.toggle("power");
      },
      resume: () => void this.resumeWork(),
    });
    this.dockerPanel = new DockerPanel(
      () => {
        if (!this.layout) return;
        this.render();
        this.renderChrome();
      },
      {
        overview: async () => (this.dockerLast = await api.dockerOverview()),
        openPaths: () => [...new Set([...this.tiles.values()].map((t) => t.path))],
        open: (tile, title, path) => this.openDockerTile(tile, title, path),
        removeImage: (host, image) => api.dockerImageRm(host, image),
        restart: (host, container) => api.dockerRestart(host, container),
        focusDeploy: (host, project) => this.focusDockerTile({ host, target: project, kind: "deploy" }),
      },
    );
    this.uploadPanel = new UploadPanel({
      project: () => (this.active ? this.projectOf(this.active) : null),
      hosts: () => this.layout?.uploadHosts ?? [],
      existing: async (tile, project) => (await this.findUpload(tile, project))?.state ?? null,
      focus: async (tile, project) => {
        const found = await this.findUpload(tile, project);
        if (found) await this.showUpload(found.key);
      },
      send: (tile, title, project) => this.openUploadTile(tile, title, project),
      onLayout: () => {
        if (!this.layout) return;
        this.render();
        this.renderChrome();
      },
    });
    // Opening, closing or resizing the panel changes the grid's width: lay out again.
    this.rail = root.querySelector(".rail")!;
    this.strip = root.querySelector(".strip")!;
    for (const el of [this.rail, this.strip]) {
      el.addEventListener("click", (e) => {
        const key = (e.target as HTMLElement).closest<HTMLElement>("[data-key]")?.dataset.key;
        if (key) this.setActive(key, true);
      });
    }
    this.strip.addEventListener("click", (e) => {
      const target = e.target as HTMLElement;
      if (target.closest("[data-strip-mode]")) return this.toggleStripProjects();
      const project = target.closest<HTMLElement>("[data-project]")?.dataset.project;
      if (project !== undefined) this.showProject(project);
    });
    this.strip.addEventListener("pointerdown", (e) => {
      const tab = (e.target as HTMLElement).closest<HTMLElement>("[data-key], [data-project]");
      if (tab) this.dragStripTab(e, tab);
    });
    this.sidePanel = new Side(() => this.layout && this.render(), {
      project: () => this.activeProject(),
      insert: (text) => this.typeIntoActive(text),
      terminal: (path) => void this.openTerminal(path),
      browser: () => this.layout?.browser ?? "auto",
      linkClick: () => this.layout?.linkClick ?? "desk",
      fileEditor: () => this.layout?.fileEditor ?? "",
      externalEditors: () => this.layout?.externalEditors ?? [],
    });
    this.side = this.sidePanel;
    root.querySelector(".middle")!.append(this.dockerPanel.el, this.uploadPanel.el, this.side.el);
    this.footer = root.querySelector(".bottom")!;

    this.palette = new Palette({
      home: () => this.home,
      projects: () => this.projects(),
      agents: () => this.agents,
      isOpen: (path, agent) => this.tiles.has(keyOf({ path, agent, instance: 0 })),
      isRunning: (path, agent) => this.running.has(keyOf({ path, agent, instance: 0 })),
      isAutostart: (path, agent) => this.layout.autostart.includes(keyOf({ path, agent, instance: 0 })),
      color: (p) => projectColor(p, this.layout.colors),
      open: (path, agent) => void this.openTile(keyOf({ path, agent, instance: 0 })),
      toggleAutostart: (path, agent) => this.toggleAutostart(keyOf({ path, agent, instance: 0 })),
      kill: (path, agent) => void this.killSession(keyOf({ path, agent, instance: 0 })),
      addFolder: () => void this.addFolder(),
      newProject: (agent, name) => void this.newProject(agent, name),
      repos: (maxAgeMs) => this.repos(maxAgeMs),
      projectsDir: () => this.layout.projectsDir ?? this.projectsDir,
      cloneRepo: (repo, agent) => void this.cloneRepo(repo, agent),
      chat: (agent) => void this.openChat(agent),
      worktrees: this.worktrees,
      sizes: this.projectSizes,
      isBusy: (path) => this.inUse(path),
      removals: this.removals,
      opens: new ProjectOpens(localStorage),
    });
    this.settings = new Settings({
      home: () => this.home,
      layoutPath: () => this.layoutPath,
      layout: () => this.layout,
      projects: () => this.projects(),
      setLaneCount: (n) => {
        this.layout.lanes = L.setLaneCount(this.layout.lanes, n);
        this.changed();
      },
      setTheme: (id) => {
        this.layout.theme = id;
        this.applyTheme();
        this.save();
        this.settingsChanged();
      },
      checkUpdate: () => this.checkUpdateNow(),
      updates: () => this.updater.status,
      installUpdate: () => this.installUpdate(),
      setFontSize: (px) => this.setFontSize(px),
      setLanguage: (id) => {
        this.layout.language = id;
        setLanguage(id);
        this.save();
        this.relabel();
        this.settingsChanged();
      },
      setBrowser: (id) => {
        this.layout.browser = id;
        this.save();
        // The side panel too while the files window has it: switching back shows its ↗ right.
        void this.sidePanel.browserChanged();
        this.settingsChanged();
      },
      setFileEditor: (cmd) => {
        this.layout.fileEditor = cmd;
        this.save();
        this.settingsChanged();
      },
      setLinkClick: (mode) => {
        this.layout.linkClick = mode;
        this.save();
        this.settingsChanged();
      },
      setUiScale: (v) => {
        this.layout.uiScale = uiScale(v);
        applyUiScale(v);
        this.save();
        this.settingsChanged();
      },
      setFilesWindow: (on) => void this.setFilesWindow(on),
      setTreeLeft: (left) => {
        this.layout.treeLeft = left;
        this.sidePanel.setTreeLeft(left);
        this.save();
        this.settingsChanged();
      },
      setTileIconScale: (v) => {
        this.layout.tileIconScale = tileIconScale(v);
        applyTileIconScale(v);
        this.save();
      },
      setUsageLayout: (v) => {
        this.layout.usageLayout = v;
        this.save();
        this.usagePopover.refresh();
      },
      setUsageShare: (v) => {
        this.layout.usageShare = v;
        this.save();
        this.usagePopover.refresh();
      },
      setDropdown: (change) => this.setDropdown(change),
      setKey: (id, accelerator) => {
        const keys = { ...this.layout.keys };
        if (accelerator === null) delete keys[id]; // the default again
        else keys[id] = accelerator; // "" = removed, no key at all
        this.layout.keys = keys;
        setCustomKeys(keys);
        this.save();
        this.renderChrome();
        this.settingsChanged();
      },
      setSuperKeys: (on) => {
        this.layout.superKeys = on;
        setSuperKeys(on);
        void api.setSuperKeys(on);
        this.save();
        this.renderChrome();
      },
      setAutoLayout: (on) => {
        this.layout.autoLayout = on;
        this.changed();
      },
      setPromptAi: (change) => {
        this.layout.promptAi = { ...this.layout.promptAi, ...change };
        setPromptAiOn(this.layout.promptAi.enabled);
        for (const tile of this.tiles.values()) tile.refreshPill();
        this.save();
      },
      setTmuxMenu: (on) => {
        this.layout.tmuxMenu = on;
        this.save();
      },
      setNameSuggestions: (on) => {
        this.layout.nameSuggestions = on;
        if (!on) for (const tile of this.tiles.values()) tile.setSuggestion(null);
        this.save();
      },
      setNotifications: (on) => {
        this.layout.notifications = on;
        this.save();
        if (on) void ensureNotificationPermission();
      },
      toggleAutostart: (p) => this.toggleAutostart(p),
      addFolder: () => this.addFolder(),
      removeFolder: (p) => {
        this.layout.extraFolders = this.layout.extraFolders.filter((f) => f !== p);
        this.projectCache = null;
        this.save();
      },
      // Rust takes the new mode on its next reading (≤5 s); the chip follows then.
      setThermal: (change) => {
        Object.assign(this.layout, change);
        this.save();
        // The colours are the chip's own: at once.
        if ("thermalColors" in change) this.paintThermal();
      },
      setCpuHidden: (hidden) => {
        this.layout.cpuHidden = hidden;
        this.save();
        this.cpuPopover.refresh();
      },
      fans: () => this.fanInfo,
      thermal: () => this.thermal,
      installFans: async () => {
        try {
          this.fanInfo = await api.fansInstall();
          return this.fanInfo.consent === "installed";
        } catch (err) {
          toast(t("fans.error", { err: String(err) }), { kind: "error", topic: "thermal" });
          return false;
        }
      },
      uninstallFans: async () => {
        try {
          this.fanInfo = await api.fansUninstall();
        } catch (err) {
          toast(t("fans.error", { err: String(err) }), { kind: "error", topic: "thermal" });
          return;
        }
        // Without the permission the fan modes fall back to what they did besides.
        const mode = this.layout.thermalMode;
        if (mode === "together") this.layout.thermalMode = "slow";
        else if (mode === "fans") this.layout.thermalMode = "off";
        this.save();
      },
      coffee: () => this.coffee,
      uninstallCoffee: async () => {
        this.coffee = await api.coffeeUninstall().catch((err) => {
          toast(t("coffee.error", { err: String(err) }), { kind: "error", topic: "coffee" });
          return this.coffee;
        });
        this.renderChrome();
      },
      agents: () => this.agents,
      addAgent: async (id, command) => {
        this.layout.agents = [...this.layout.agents.filter((a) => a.id !== id), { id, command }];
        await this.saveNow();
      },
      removeAgent: async (id) => {
        this.layout.agents = this.layout.agents.filter((a) => a.id !== id);
        await this.saveNow();
      },
      setAccounts: (change) => this.setAccounts(change),
      setExternalEditors: (editors) => {
        this.layout.externalEditors = editors;
        this.filesWindow?.settingsChanged();
        // Rust reads them from layout.json when it opens a file: on disk at once.
        clearTimeout(this.saveTimer);
        return this.persist();
      },
      setDockerHosts: (hosts) => {
        this.layout.dockerHosts = hosts;
        this.renderChrome();
        clearTimeout(this.saveTimer);
        return this.persist();
      },
      setUploadHosts: (hosts) => {
        this.layout.uploadHosts = hosts;
        this.renderChrome();
        this.uploadPanel.hostsChanged();
        clearTimeout(this.saveTimer);
        return this.persist();
      },
      githubRepos: (fresh) => this.repos(fresh ? 0 : undefined),
    });
  }

  async start(): Promise<void> {
    // Listen before reading the snapshot so no state change falls in between.
    await listen<SessionState>("session-state", (e) => this.onHookState(e.payload));
    // How a Ctrl+G prompt rewrite goes, for the tile's pill (prompt_status.rs).
    await listen<PromptAiStatus>("prompt-ai", (e) => {
      [...this.tiles.values()].find((t) => t.slug === e.payload.slug)?.promptStatus(e.payload);
    });
    await listen<PtyExit>("pty-exit", (e) => void this.onPtyExit(e.payload));
    await listen<CoffeeStatus>("coffee", (e) => this.onCoffeeStopped(e.payload));
    // macOS: desk catches ⌘Q / ⌘⇧Q itself, before its menu (Quit) and the Apple menu (Log Out).
    await listen<"close" | "kill">("shortcut", (e) => this.onShortcut(e.payload));
    // Linux with Start as the shortcut key: the window took Start+key (WebKitGTK
    // never shows Start to the page); it goes to the same key listeners as any key.
    await listen<SuperKey>("super-key", (e) => window.dispatchEvent(new KeyboardEvent("keydown", superKeyEvent(e.payload))));
    // Docked at the top of the screen: no traffic lights to make room for.
    await listen<boolean>("dropdown", (e) => {
      this.docked = e.payload;
      document.documentElement.toggleAttribute("data-dropdown", e.payload);
      this.renderChrome();
    });
    void getVersion().then((v) => {
      this.version = v;
      this.renderChrome();
    });
    // You dragged the dropdown's edge: the next one comes down this tall.
    await listen<number>("dropdown-height", (e) => {
      this.layout.dropdownHeight = e.payload;
      this.save();
      if (this.settings.isOpen) this.settings.render();
    });
    // The bell follows every notice without redrawing the bar.
    notices.onChange(() => {
      const slot = this.footer.querySelector("[data-notices-slot]");
      if (slot) slot.innerHTML = bellHtml(notices.state());
    });
    this.footer.addEventListener("click", (e) => {
      if ((e.target as HTMLElement).closest("[data-notices-open]")) return toggleNoticeHistory();
      if (!(e.target as HTMLElement).closest("[data-pin]")) return;
      void this.setDropdown({ dropdownAutohide: !this.layout.dropdownAutohide }).then(() => {
        if (this.settings.isOpen) this.settings.render();
      });
    });
    this.top.addEventListener("click", (e) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>("[data-coffee]")?.dataset.coffee;
      if (a === "cycle") void this.cycleCoffee();
      if (a === "restore") void this.restoreSleep();
      const t = (e.target as HTMLElement).closest<HTMLElement>("[data-top]")?.dataset.top;
      if (t === "browser") this.side.browse();
      if (t === "thermal") this.cpuPopover.toggle();
      if (t === "docker") this.dockerPanel.toggle();
      if (t === "files") {
        this.side.toggleFiles();
        this.renderChrome(); // the folder's pressed state
      }
      if (t === "git") void this.gitWindow.toggle();
      if (t === "upload") this.uploadPanel.toggle();
      if (t === "thermal-resume") void this.resumeWork();
      if (t === "update") void this.installUpdate();
      if (t === "leave") void api.dropdownLeave();
      if (t === "quit") void this.quit();
      if (t === "settings") this.run({ type: "settings" });
      if (t === "background") void this.showBackground();
      const chip = (e.target as HTMLElement).closest<HTMLElement>("[data-usage]")?.dataset.usage;
      if (chip) this.usagePopover.toggle(chip);
    });
    const boot = await api.bootstrap();
    // First launch: the system's language, kept from now on.
    const saved = boot.layout.language ?? "";
    const language: Language = isLanguage(saved) ? saved : detectLanguage();
    setLanguage(language);
    this.side.relabel();
    this.coffee = await api.coffeeStatus();
    this.fanInfo = await api.fansInfo().catch(() => null);
    this.agents = await api.listAgents();
    this.home = boot.home;
    this.layoutPath = boot.layoutPath;
    this.projectsDir = boot.projectsDir;
    this.chatPath = await api.chatDir().catch(() => "");
    for (const s of boot.states) {
      this.hook.set(s.slug, s);
      // Finished before desk started: nothing new to point at.
      this.shown.set(s.slug, advance(undefined, s, true));
    }
    for (const s of boot.sessions) this.running.add(keyOf(s));
    this.tmuxMissing = boot.tmuxMissing;
    setSearchInTmux(boot.persistent);
    if (boot.tmuxMissing) {
      const install = PLATFORM === "mac" ? "brew install tmux" : "sudo apt install tmux";
      toast(t("app.noTmux", { install }), { kind: "warn", ms: 15000, topic: "sessions" });
    }

    this.layout = {
      ...boot.layout,
      colors: boot.layout.colors ?? {},
      agents: boot.layout.agents ?? [],
      claudeAccounts: boot.layout.claudeAccounts ?? [],
      tileAccounts: boot.layout.tileAccounts ?? {},
      projectAccounts: boot.layout.projectAccounts ?? {},
      runs: boot.layout.runs ?? {},
      // Conversations used to sit in the active project's card: back to their own.
      cards: Object.fromEntries(Object.entries(boot.layout.cards ?? {}).filter(([k]) => parseKey(k).path !== this.chatPath)),
      autoLayout: boot.layout.autoLayout ?? true,
      widths: boot.layout.widths ?? [],
      heights: boot.layout.heights ?? {},
      sizes: boot.layout.sizes ?? {},
      modes: boot.layout.modes ?? {},
      tabs: boot.layout.tabs ?? {},
      stripProjects: boot.layout.stripProjects ?? false,
      theme: boot.layout.theme ?? "desk",
      browser: boot.layout.browser ?? "auto",
      linkClick: boot.layout.linkClick ?? "desk",
      fontSize: boot.layout.fontSize || DEFAULT_FONT_SIZE,
      minimized: boot.layout.minimized ?? [],
      titles: boot.layout.titles ?? {},
      saved: boot.layout.saved ?? {},
      dropdown: boot.layout.dropdown ?? PLATFORM === "mac",
      dropdownHeight: boot.layout.dropdownHeight || 50,
      dropdownAutohide: boot.layout.dropdownAutohide ?? true,
      dropdownHotkey: boot.layout.dropdownHotkey || DEFAULT_HOTKEY(),
      dropdownAnimation: boot.layout.dropdownAnimation ?? 200,
      keys: boot.layout.keys ?? {},
      superKeys: boot.layout.superKeys ?? false,
      tmuxMenu: boot.layout.tmuxMenu ?? false,
      nameSuggestions: boot.layout.nameSuggestions ?? true,
      fileEditor: boot.layout.fileEditor ?? "",
      externalEditors: boot.layout.externalEditors ?? [],
      filesWindow: boot.layout.filesWindow ?? false,
      treeLeft: boot.layout.treeLeft ?? false,
      thermalMode: boot.layout.thermalMode ?? "slow",
      thermalLimit: boot.layout.thermalLimit ?? DEFAULT_LIMIT,
      fanSteps: boot.layout.fanSteps?.length ? boot.layout.fanSteps : DEFAULT_STEPS,
      fanMargin: boot.layout.fanMargin ?? DEFAULT_FAN_MARGIN,
      fanWait: boot.layout.fanWait ?? DEFAULT_FAN_WAIT,
      emergencyOn: boot.layout.emergencyOn ?? false,
      emergencyAt: boot.layout.emergencyAt ?? DEFAULT_EMERGENCY,
      thermalColors: boot.layout.thermalColors ?? null,
      cpuHidden: boot.layout.cpuHidden ?? [],
      uiScale: uiScale(boot.layout.uiScale),
      tileIconScale: tileIconScale(boot.layout.tileIconScale),
      usageLayout: boot.layout.usageLayout === "all" ? "all" : "tabs",
      usageShare: boot.layout.usageShare === "transcripts" ? "transcripts" : "cost",
      language,
      lanes: L.restore(boot.layout.lanes, boot.layout.autostart, boot.layout.lanes.length),
    };
    setCustomKeys(this.layout.keys);
    setSuperKeys(this.layout.superKeys);
    this.sidePanel.setTreeLeft(this.layout.treeLeft);
    applyUiScale(this.layout.uiScale);
    applyTileIconScale(this.layout.tileIconScale);
    if (language !== boot.layout.language) this.save();
    this.applyTheme();
    // The files window itself is made on demand (⌘F, the folder...), never at start.
    if (this.layout.filesWindow) this.usePanel(this.newFilesWindow());
    // Another app (iTerm's hotkey window...) may hold ⌘` already.
    if (this.layout.dropdown) void api.dropdownApply().catch((err) => toast(`Dropdown: ${err}`, { kind: "error" }));
    setTerminalFontSize(this.layout.fontSize);
    setPromptAiOn(this.layout.promptAi?.enabled ?? false);
    // Every 5 s from Rust while the temperature or the slowing changes.
    await listen<ThermalStatus>("thermal", (e) => this.onThermal(e.payload));
    this.thermal = await api.thermalStatus().catch(() => null);

    window.addEventListener("keydown", (e) => this.onKey(e), true);
    for (const type of ["paste", "drop", "keypress", "input"]) {
      window.addEventListener(type, (e) => this.locked && !isLockField(e.target) && (e.preventDefault(), e.stopPropagation()), true);
    }
    // A file dropped where nothing takes it would replace desk with the file
    // (WebKit opens it), leaving no way back: take every file drop here.
    window.addEventListener("dragover", (e) => {
      if (e.defaultPrevented || !e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = this.tileAt(e.target) ? "copy" : "none";
    });
    window.addEventListener("drop", (e) => {
      if (e.defaultPrevented || !e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      const tile = this.tileAt(e.target);
      if (tile) void this.dropFiles(tile);
    });
    if (await api.isLocked()) this.showLock();
    let resizeTimer: number | undefined;
    window.addEventListener("resize", () => {
      this.fitAll();
      // Cards too low for their sessions turn to tabs: look again once resizing settles.
      clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => this.render(), 120);
    });

    // Reattach every tile from the saved layout (starting sessions tmux lost) and the autostart ones.
    const keys = L.flatten(this.layout.lanes);
    const opened = await Promise.all(keys.map((k) => this.createTile(k, true)));
    keys.forEach((k, i) => {
      if (opened[i]) return;
      // A Docker or upload tile never comes back (createTile dropped what it kept): not kept for the next start.
      if (["docker", "upload"].includes(parseKey(k).agent)) {
        this.layout.lanes = L.remove(this.layout.lanes, k);
        return;
      }
      // Keep it in the saved layout (volume not mounted, tmux not ready...) for the next start.
      this.missing.push({ key: k, lane: this.layout.lanes.findIndex((l) => l.includes(k)) });
      this.layout.lanes = L.remove(this.layout.lanes, k);
    });
    this.render();
    await Promise.all([...this.tiles.values()].map((t) => t.start().catch((err) => toast(`${t.name}: ${err}`, { kind: "error", topic: "sessions" }))));
    // Tiles named before desk saved conversations save theirs now.
    for (const tile of this.tiles.values()) this.syncSaved(tile);
    this.focusIndex(0);
    this.save();
    void this.poll();
    setInterval(() => void this.poll(), POLL_MS);
    // How long each state has lasted, on tiles and tabs.
    setInterval(() => tick(document, Date.now() / 1000), 1000);
    // Back at desk: the tile you return to is looked at.
    window.addEventListener("focus", () => {
      if (this.active) this.seeTile(this.active);
    });
    void this.sidePanel.browserChanged(); // kept current in either mode (switching back shows it)
    // Shortly after start, then every half hour (updates.ts). A look at the
    // clock each minute: a laptop that slept asks as soon as it wakes.
    window.setTimeout(() => void this.checkUpdateIfDue(), 10_000);
    setInterval(() => void this.checkUpdateIfDue(), 60_000);
    if (this.layout.notifications) void ensureNotificationPermission();
    if (!this.tiles.size) void this.palette.show();
  }

  // ---- tiles -------------------------------------------------------------

  /** `restore`: a tile of the saved layout at startup, whose Claude takes up its last conversation if tmux lost the session. */
  private async createTile(key: string, restore = false): Promise<Tile | null> {
    const spec = parseKey(key);
    const resume = this.resuming.get(key);
    this.resuming.delete(key);
    const fresh = !this.running.has(key);
    const startedAt = Math.floor(Date.now() / 1000);
    // A Claude session runs on its account (accounts.ts): kept for its key, so
    // a restart or a restore starts it on the same one. One running with none
    // kept was started before there were accounts: on the default one.
    let account = "";
    if (spec.agent === "claude") {
      const main = this.layout.claudeAccounts[0]?.id;
      if (!fresh && main && !this.layout.tileAccounts[key]) this.layout.tileAccounts[key] = main;
      account = accountFor(this.layout, key, spec.path);
      if (account && fresh) this.layout.tileAccounts[key] = account;
    }
    const confirmed = this.confirmedStarts.delete(key);
    // A Docker or upload tile is its command's own to start again, never restored: tmux lost it, so it goes.
    if ((spec.agent === "docker" || spec.agent === "upload") && restore && fresh) {
      this.forgetKey(key);
      this.save();
      return null;
    }
    // An upload whose session tmux kept: back as a tile only while rsync still runs.
    // One that finished (its shell keeps the session) ends here and its key is dropped.
    if (spec.agent === "upload" && restore && !fresh) {
      const slug = (await api.listSessions().catch(() => [])).find((s) => keyOf(s) === key)?.slug;
      // A failed check keeps it: better a tile too many than a running upload killed.
      if (slug && !(await api.uploadRunning(slug).catch(() => true))) {
        await this.endSession(key);
        return null;
      }
    }
    // A deploy that ended runs again only when asked in the Docker panel, never from "Przywróć" or ⌘⇧T.
    if (spec.agent === "docker" && blockedDeploy(this.layout.docker[key], !fresh, confirmed)) {
      this.forgetKey(key);
      this.closed = this.closed.filter((c) => c.key !== key);
      this.save();
      toast(t("docker.deployAgain"), { topic: "sessions" });
      return null;
    }
    // An upload runs only from a click confirmed in the Upload panel, never again from "Przywróć" or ⌘⇧T.
    if (spec.agent === "upload" && blockedUpload(this.layout.uploads[key], !fresh, confirmed)) {
      this.forgetKey(key);
      this.closed = this.closed.filter((c) => c.key !== key);
      this.save();
      toast(t("upload.sendAgain"), { topic: "sessions" });
      return null;
    }
    try {
      const command =
        spec.agent === "docker"
          ? JSON.stringify(this.layout.docker[key])
          : spec.agent === "upload"
            ? JSON.stringify(this.layout.uploads[key])
            : this.layout.runs[key];
      // Only the confirmed click may start a deploy or an upload: Rust checks tmux itself, so a stale `running` cannot re-run one.
      const slug = await api.openSession(spec.path, spec.agent, spec.instance, command, resume, restore, account, confirmed);
      this.running.add(key);
      // A session started anew under a slug used before: the old state names
      // another conversation (a name given now would save that one).
      const stale = this.hook.get(slug);
      if (fresh && stale && stale.ts < startedAt) {
        this.hook.delete(slug);
        this.shown.delete(slug);
      }
      if (fresh) this.nameTopics.forget(slug);
      // Open again: no longer kept in the layout on its behalf.
      this.missing = this.missing.filter((m) => m.key !== key);
      this.endings.forget(key);
      this.usageAt = 0; // a new harness may need its limits on the next poll
      if (this.tiles.has(key)) return null; // opened meanwhile (startup restore vs palette)
      const tile = new Tile(spec, slug, (t, a) => void this.onTileAction(t, a));
      tile.detail = this.layout.runs[key] ?? null;
      tile.setName(this.layout.titles[key] ?? null);
      tile.onRename = (name) => this.renameTile(key, name);
      tile.el.querySelector("header")!.addEventListener("pointerdown", (e) => {
        if (!(e.target as HTMLElement).closest("button, input")) this.dragTile(e, key);
      });
      tile.chat = spec.path === this.chatPath;
      // One color per project (shared by its agents and sub-sessions), distinct from other projects.
      const taken = [...this.tiles.values()]
        .filter((t) => t.path !== spec.path)
        .map((t) => this.layout.colors[t.path])
        .filter((i) => i !== undefined);
      this.layout.colors[spec.path] = pickColor(spec.path, this.layout.colors, taken);
      tile.setColor(projectColor(spec.path, this.layout.colors));
      this.showAccount(tile);
      this.tiles.set(key, tile);
      // A session that was already running: the title its conversation has.
      const known = this.hook.get(slug);
      if (known) void this.suggestName(tile, known, true);
      return tile;
    } catch (err) {
      // A deploy Rust would not start (its session had ended after all): forgotten like one refused above, one toast.
      if (spec.agent === "docker" && blockedDeploy(this.layout.docker[key], false, confirmed)) {
        this.running.delete(key);
        this.forgetKey(key);
        this.closed = this.closed.filter((c) => c.key !== key);
        this.save();
      }
      // The same for an upload Rust would not start.
      if (spec.agent === "upload" && blockedUpload(this.layout.uploads[key], false, confirmed)) {
        this.running.delete(key);
        this.forgetKey(key);
        this.closed = this.closed.filter((c) => c.key !== key);
        this.save();
      }
      toast(t("app.openFailed", { agent: spec.agent, path: spec.path, err: String(err) }), { kind: "error", topic: "sessions" });
      return null;
    }
  }

  openTile(key: string): Promise<void> {
    if (this.tiles.has(key)) {
      this.setActive(key, true);
      return Promise.resolve();
    }
    let pending = this.opening.get(key);
    if (!pending) {
      pending = this.doOpenTile(key).finally(() => this.opening.delete(key));
      this.opening.set(key, pending);
    }
    return pending;
  }

  private async doOpenTile(key: string): Promise<void> {
    this.missing = this.missing.filter((m) => m.key !== key);
    const tile = await this.createTile(key);
    if (!tile) return;
    this.place(key);
    this.render();
    try {
      await tile.start();
    } catch (err) {
      toast(`${tile.name}: ${err}`, { kind: "error", topic: "sessions" });
    }
    this.setActive(key, true);
    this.save();
    void this.poll();
  }

  /** A plain conversation, not about any project: a new session each time. */
  private async openChat(agent = "claude"): Promise<void> {
    const path = await api.chatDir();
    this.chatPath = path;
    const taken = [...(await api.listSessions()), ...this.tiles.values()];
    // Its own "rozmowa" card, like a new project (not inside the active one's).
    await this.openTile(keyOf({ path, agent, instance: nextInstance(taken, path, agent) }));
  }

  /** Pick a branch for the project and `git switch` to it (git refuses rather than drop changes). */
  private async switchBranch(path: string): Promise<void> {
    const tiles = [...this.tiles.values()].filter((t) => t.path === path);
    const name = tiles[0]?.name ?? path;
    let branches: string[];
    try {
      branches = await api.gitBranches(path);
    } catch (err) {
      return toast(`${name}: ${err}`, { kind: "error", topic: "projects" });
    }
    const current = tiles[0]?.branch ?? null;
    const choice = (await pickBox(`Branch · ${name}`, branches, { current }))?.value;
    if (!choice || choice === current) return;
    if (tiles.some((t) => t.state === "working" || t.running !== null)) {
      const ok = await confirmBox(t("app.busyBranch", { name, branch: choice }), t("app.switch"));
      if (!ok) return;
    }
    try {
      await api.gitSwitch(path, choice);
      toast(`${name}: ${choice}`, { kind: "ok", topic: "projects" });
    } catch (err) {
      toast(`${name}: ${err}`, { kind: "error", topic: "projects" });
    }
    void this.poll();
  }

  /** Focuses the Docker tile of the same kind, host and target; one whose tile was
   *  closed but whose tmux session still runs is attached again. False when none. */
  private focusDockerTile(tile: DockerTile): boolean {
    if (!this.layout) return false;
    const open = [...this.tiles.keys()];
    const found = findDockerSession(this.layout.docker, open, [...this.running].filter((k) => !this.tiles.has(k)), tile.host, tile.target, tile.kind);
    if (found === null) return false;
    // Still running in tmux with its tile closed (⌘Q): attached again, not started twice.
    // Through reopen, which asks tmux first: one that ended since the last poll is refused, not re-run.
    if (found.open) this.setActive(found.key, true);
    else void this.reopen(found.key, null);
    return true;
  }

  /** ⌘U: run one of the project's commands (dev server, tests...) in its card. */
  private async runInProject(path: string): Promise<void> {
    const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
    const targets = await api.runTargets(path);
    if (!targets.length) return toast(t("app.nothingToRun", { name }), { topic: "projects" });
    const source = new Map(targets.map((t) => [t.command, t.source]));
    const picked = await pickBox(t("common.runPick", { name }), [...source.keys()], { note: (c) => source.get(c) ?? "" });
    if (!picked) return;
    await this.runCommandInProject(path, picked.value);
  }

  /** A `run` tile in the project's card with this command. */
  private async runCommandInProject(path: string, command: string): Promise<void> {
    const taken = [...(await api.listSessions()), ...this.tiles.values()];
    const key = keyOf({ path, agent: "run", instance: nextInstance(taken, path, "run") });
    this.layout.runs[key] = command;
    await this.openTile(key);
  }

  /** The Upload panel exists: a server is set up and this is not Windows (no rsync there). */
  private uploadAvailable(): boolean {
    return PLATFORM !== "windows" && (this.layout?.uploadHosts.length ?? 0) > 0;
  }

  /** The session sending `tile.file` of `project` to that user@host: an open
   *  tile's, else one left in tmux without a tile. `state`: whether its rsync
   *  still runs (the shell after it keeps the session alive once it finished). */
  private async findUpload(tile: UploadTile, project: string): Promise<{ key: string; state: "running" | "finished" } | null> {
    // `file` is relative to the project: the same name in another project is another file.
    const ofProject = (keys: string[]) => keys.filter((k) => parseKey(k).path === project);
    const sessions = await api.listSessions();
    const live = sessions.map((s) => keyOf(s)).filter((k) => !this.tiles.has(k));
    const key =
      findUploadSession(this.layout.uploads, ofProject([...this.tiles.keys()]), tile) ??
      findUploadSession(this.layout.uploads, ofProject(live), tile);
    if (key === null) return null;
    const slug = this.tiles.get(key)?.slug ?? sessions.find((s) => keyOf(s) === key)?.slug;
    // A failed check counts as running: shown rather than a second rsync started.
    const running = slug ? await api.uploadRunning(slug).catch(() => true) : false;
    return { key, state: running ? "running" : "finished" };
  }

  /** An upload's tile to the front; one left in tmux is attached again (Rust reattaches, never restarts). */
  private async showUpload(key: string): Promise<void> {
    if (this.tiles.has(key)) return this.setActive(key, true);
    this.running.add(key);
    await this.openTile(key);
  }

  /** "Wyślij", confirmed in the Upload panel: rsync of `tile.file` in a card of
   *  `project`, the folder it was confirmed against. The same file to the same
   *  user@host still sending goes to that tile instead of starting twice; one
   *  that finished ends first and sends again (`--partial` resumes). */
  private async openUploadTile(tile: UploadTile, title: string, project: string): Promise<void> {
    const found = await this.findUpload(tile, project);
    const plan = openPlan(found?.state ?? null);
    if (found && plan === "focus") return this.showUpload(found.key);
    if (found && plan === "replace") await this.endSession(found.key);
    const taken = [...(await api.listSessions()), ...this.tiles.values()];
    const key = keyOf({ path: project, agent: "upload", instance: nextInstance(taken, project, "upload") });
    this.layout.uploads[key] = tile;
    this.layout.titles[key] = title;
    this.confirmedStarts.add(key);
    try {
      await this.openTile(key);
    } finally {
      this.confirmedStarts.delete(key);
    }
    // Not opened: nothing may stay under a key the next tile would reuse.
    if (!this.tiles.has(key)) {
      this.forgetKey(key);
      this.save();
    }
  }

  /** Logs, a shell or a deploy of Docker in a card: of `folder` when given (a
   *  deploy, confirmed in the panel), else of the project the container belongs
   *  to (the home folder when none matches). */
  private async openDockerTile(tile: DockerTile, title: string, folder?: string): Promise<void> {
    if (tile.kind === "deploy") return this.openDockerTileNow(tile, title, folder);
    // A second click on the same logs or shell goes to the tile that is already there,
    // or is ignored while the first is still being opened (the awaits below).
    if (this.focusDockerTile(tile)) return;
    const id = `${tile.host}|${tile.target}|${tile.kind}`;
    if (this.openingDocker.has(id)) return;
    this.openingDocker.add(id);
    try {
      await this.openDockerTileNow(tile, title, folder);
    } finally {
      this.openingDocker.delete(id);
    }
  }

  private async openDockerTileNow(tile: DockerTile, title: string, folder?: string): Promise<void> {
    // A deploy runs from the folder it was asked for, never from a guess.
    const path = folder ?? (await this.dockerFolder(tile));
    const taken = [...(await api.listSessions()), ...this.tiles.values()];
    const key = keyOf({ path, agent: "docker", instance: nextInstance(taken, path, "docker") });
    this.layout.docker[key] = tile;
    this.layout.titles[key] = title;
    if (tile.kind === "deploy") this.confirmedStarts.add(key);
    try {
      await this.openTile(key);
    } finally {
      this.confirmedStarts.delete(key);
    }
    // Not opened: nothing may stay under a key the next tile would reuse.
    if (!this.tiles.has(key)) {
      this.forgetKey(key);
      this.save();
    }
  }

  /** The project folder named like the container or its compose project, else the home folder. */
  private async dockerFolder(tile: DockerTile): Promise<string> {
    const container = this.dockerLast?.hosts.find((h) => h.name === tile.host)?.containers.find((c) => c.name === tile.target);
    const wanted = [tile.target, container?.project].filter((n): n is string => !!n).map((n) => n.toLowerCase());
    const projects = await api.listProjects(this.layout.extraFolders).catch(() => []);
    const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop()?.toLowerCase() ?? "";
    return projects.find((p) => wanted.includes(base(p.path)))?.path ?? this.home;
  }

  /** A plain shell in a project's card (in the home folder with no tile focused). */
  private async openTerminal(path: string): Promise<void> {
    const taken = [...(await api.listSessions()), ...this.tiles.values()];
    await this.openTile(keyOf({ path, agent: "shell", instance: nextInstance(taken, path, "shell") }));
  }

  /** ⌘S: the project's saved Claude conversations, then its recent ones. One
   *  still in a tile gets the focus; another opens in a new tile with
   *  `claude --resume`, under its saved name. */
  private async pickConversation(path: string): Promise<void> {
    const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
    const names = this.layout.saved[path] ?? {};
    let found: Conversation[];
    try {
      found = await api.recentConversations(path, Object.keys(names));
    } catch (err) {
      return toast(t("app.conversationsFailed", { err: String(err) }), { kind: "error", topic: "sessions" });
    }
    if (!found.length) return toast(t("app.noConversations", { name }), { topic: "sessions" });
    const c = await conversationBox(t("app.conversations", { name }), found, {
      names,
      isOpen: (id) => this.tileOfConversation(path, id) !== undefined,
      onName: (id, given) => this.nameConversation(path, id, given),
      account: (c) => (hasAccounts(this.layout) ? (accountById(this.layout, c.account)?.name ?? null) : null),
    });
    if (!c) return;
    const open = this.tileOfConversation(path, c.id);
    if (open) return this.setActive(open, true);
    const taken = [...(await api.listSessions()), ...this.tiles.values()];
    const key = keyOf({ path, agent: "claude", instance: nextInstance(taken, path, "claude") });
    const saved = this.layout.saved[path]?.[c.id];
    if (saved) this.layout.titles[key] = saved;
    // A conversation is kept by the account it was held on: it resumes there.
    if (c.account) this.layout.tileAccounts[key] = c.account;
    this.resuming.set(key, c.id);
    await this.openTile(key);
  }

  /** The tile holding Claude conversation `id` of project `path` right now. */
  private tileOfConversation(path: string, id: string): string | undefined {
    return [...this.tiles.entries()].find(([, tile]) => {
      const hook = this.hook.get(tile.slug);
      return tile.path === path && hook?.sessionId === id && hook.state !== "exited";
    })?.[0];
  }

  /** The Claude conversation in a tile, while Claude runs in it. */
  private conversationIn(tile: Tile): string | null {
    const hook = this.hook.get(tile.slug);
    return tile.agent === "claude" && hook && hook.state !== "exited" ? hook.sessionId : null;
  }

  /** ⌘S: save a conversation under a name ("" forgets it); a tile holding it takes the name. */
  private nameConversation(path: string, id: string, name: string): void {
    this.layout.saved = setSaved(this.layout.saved, path, id, name);
    const key = this.tileOfConversation(path, id);
    if (key) {
      if (name) this.layout.titles[key] = name;
      else delete this.layout.titles[key];
      this.tiles.get(key)?.setName(name);
      this.render();
    }
    this.save();
  }

  /** A Claude tile's name follows the conversation in it (saved.ts): saved
   *  when named, the default again after /clear. */
  private syncSaved(tile: Tile): void {
    const sync = syncTile(this.layout.saved, tile.path, this.layout.titles[tile.key] ?? null, this.conversationIn(tile));
    if (sync.save !== undefined) this.layout.saved = setSaved(this.layout.saved, tile.path, this.conversationIn(tile)!, sync.save);
    if (sync.title !== undefined) {
      if (sync.title) this.layout.titles[tile.key] = sync.title;
      else delete this.layout.titles[tile.key];
      tile.setName(sync.title);
      this.render();
    }
    if (sync.save !== undefined || sync.title !== undefined) this.save();
  }

  /** Another session of the same agent in the same project, next to it. A
   *  Claude one asks which account (with two or more), its tile's first. */
  private async openSub(tile: Tile): Promise<void> {
    const sessions = await api.listSessions();
    const taken = [...sessions, ...[...this.tiles.values()]];
    const key = keyOf({ path: tile.path, agent: tile.agent, instance: nextInstance(taken, tile.path, tile.agent) });
    if (tile.agent === "claude") {
      const current = accountFor(this.layout, tile.key, tile.path);
      const account = hasAccounts(this.layout) ? await this.askAccount(t("app.accountNew", { name: tile.name }), current) : current;
      if (account === null) return;
      if (account) this.layout.tileAccounts[key] = account;
      if (account !== current) this.layout.projectAccounts[tile.path] = account;
    }
    await this.openTile(key);
  }

  /** Pick a Claude account, `current` first (↵ keeps it); null on Esc. */
  private async askAccount(title: string, current: string): Promise<string | null> {
    const list = this.layout.claudeAccounts;
    const first = accountById(this.layout, current);
    const ordered = [...(first ? [first] : []), ...list.filter((a) => a.id !== first?.id)];
    const picked = await pickBox(title, ordered.map(accountLabel), { current: first ? accountLabel(first) : null });
    if (!picked) return null;
    return ordered.find((a) => accountLabel(a) === picked.value)?.id ?? null;
  }

  /** The tile's account label and edge (Claude tiles, two or more accounts). */
  private showAccount(tile: Tile): void {
    const a = tile.agent === "claude" && hasAccounts(this.layout) ? accountById(this.layout, accountFor(this.layout, tile.key, tile.path)) : undefined;
    tile.setAccount(a ? { name: a.name, color: accountColor(this.layout, a.id) } : null);
  }

  /** Click on a tile's account label or ⌘⇧A: run its Claude on another account. */
  private async switchAccount(tile: Tile): Promise<void> {
    if (tile.agent !== "claude") return toast(t("app.accountOnlyClaude"), { topic: "sessions" });
    if (!hasAccounts(this.layout)) return toast(t("app.accountNone"), { topic: "sessions" });
    const from = accountById(this.layout, accountFor(this.layout, tile.key, tile.path))!;
    const to = accountById(this.layout, await this.askAccount(t("app.accountPick", { name: tile.name }), from.id));
    if (!to || to.id === from.id) return;
    const ok = await confirmBox(t("app.accountSwitchConfirm", { name: tile.name, to: to.name, from: from.name }), t("app.accountSwitch"));
    if (!ok || this.tiles.get(tile.key) !== tile) return;
    // The tile stays where it is: its session ends and starts again on `to`,
    // and the terminal attaches to the new one. The old pty's exit is not a
    // session ending (no tile has its id any more).
    const old = tile.ptyId;
    tile.ptyId = null;
    if (old !== null) await api.ptyClose(old);
    await api.killSession(tile.slug).catch(() => {});
    this.hook.delete(tile.slug);
    this.layout.tileAccounts[tile.key] = to.id;
    this.layout.projectAccounts[tile.path] = to.id;
    this.save();
    try {
      await api.openSession(tile.path, tile.agent, tile.instance, undefined, undefined, false, to.id, false);
    } catch (err) {
      return toast(t("app.openFailed", { agent: tile.agent, path: tile.path, err: String(err) }), { kind: "error", topic: "sessions" });
    }
    this.running.add(tile.key);
    tile.update({ state: "starting" });
    this.showAccount(tile);
    await tile.attach();
    if (old !== null) this.earlyExits.delete(old);
    this.usageAt = 0;
    this.renderChrome();
    toast(t("app.accountSwitched", { name: tile.name, account: to.name }), { kind: "ok", topic: "sessions" });
  }

  /** Options changed the accounts: tiles and the top bar show them anew. */
  private setAccounts(change: Pick<Layout, "claudeAccounts" | "tileAccounts" | "projectAccounts">): Promise<void> {
    Object.assign(this.layout, change);
    for (const tile of this.tiles.values()) this.showAccount(tile);
    this.usageAt = 0;
    this.renderChrome();
    // Rust reads the accounts from the file when a session starts.
    clearTimeout(this.saveTimer);
    return this.persist();
  }

  /** Close the tile; the tmux session keeps running in the background. */
  closeTile(key: string): void {
    const tile = this.tiles.get(key);
    if (!tile) return;
    const order = L.flatten(this.layout.lanes);
    const at = order.indexOf(key);
    tile.dispose();
    this.tiles.delete(key);
    this.layout.lanes = L.remove(this.layout.lanes, key);
    const full = this.fullscreen === key;
    if (full) this.fullscreen = null;
    this.changed();
    const next = order.filter((k) => k !== key)[Math.max(0, at - 1)];
    // Fullscreen stays on, like closing a tab: the neighbour takes the screen.
    if (next && full) this.toggleFullscreen(next);
    else if (next) this.setActive(next, true);
    else this.grid.classList.remove("has-full");
  }

  /** ⌘Q or ✕: the tile goes, and ⌘⇧T can bring it back. An upload tile ends its session instead (closeUpload). */
  private closeByUser(key: string): void {
    if (parseKey(key).agent === "upload") return void this.closeUpload(key);
    const tile = this.tiles.get(key);
    if (!tile) return;
    const sessionId = this.hook.get(tile.slug)?.sessionId ?? null;
    this.closed = [...this.closed.filter((c) => c.key !== key), { key, sessionId }].slice(-CLOSED_KEPT);
    this.closeTile(key);
  }

  /** ⌘Q or ✕ on an upload tile: its session ends (rsync stops; `--partial` lets
   *  the next "Wyślij" finish it). While rsync still runs, asked first. */
  private async closeUpload(key: string): Promise<void> {
    const tile = this.tiles.get(key);
    if (!tile || this.closingUploads.has(key)) return;
    this.closingUploads.add(key);
    try {
      // A failed check asks rather than stopping an upload unasked.
      if (closePlan(await api.uploadRunning(tile.slug).catch(() => true)) === "ask") {
        const up = this.layout.uploads[key];
        const message = t("upload.closeRunning", { file: up?.file ?? tile.name, host: up?.host ?? "" });
        if ((await choiceBox(message, t("upload.stopClose"), { cancelLabel: t("upload.continue") })) !== "ok") return;
      }
      await this.endSession(key);
    } finally {
      this.closingUploads.delete(key);
    }
  }

  /** ⌘⇧T: the last closed tile again. */
  private async reopenClosed(): Promise<void> {
    let last = this.closed.pop();
    while (last && this.tiles.has(last.key)) last = this.closed.pop(); // opened again meanwhile
    if (!last) return toast(t("app.nothingToReopen"), { topic: "sessions" });
    await this.reopen(last.key, last.sessionId);
  }

  /** A tile again (⌘⇧T, "Przywróć" on a notice). Its session still runs in
   *  tmux and is attached as it was; one that ended starts again, Claude with
   *  its conversation (`--resume`). */
  private async reopen(key: string, sessionId: string | null): Promise<void> {
    if (this.tiles.has(key)) return this.openTile(key);
    const alive = (await api.listSessions()).some((s) => keyOf(s) === key);
    if (!alive) this.running.delete(key); // ended meanwhile: starts anew (a deploy is refused, see createTile)
    if (!alive && sessionId && parseKey(key).agent === "claude") this.resuming.set(key, sessionId);
    await this.openTile(key);
  }

  async killSession(key: string): Promise<void> {
    const spec = parseKey(key);
    const name = spec.path.split(/[\\/]/).pop() ?? spec.path;
    if (!(await confirmBox(t("app.killConfirm", { agent: spec.agent, name }), t("app.kill")))) return;
    await this.endSession(key);
    this.palette.refresh();
  }

  /** Kill the session and forget what desk kept for its tile. */
  private async endSession(key: string): Promise<void> {
    const tile = this.tiles.get(key);
    if (tile) this.closeTile(key);
    const slug = tile?.slug ?? (await api.listSessions()).find((s) => keyOf(s) === key)?.slug;
    if (slug) await api.killSession(slug).catch((err) => toast(String(err), { kind: "error", topic: "sessions" }));
    this.running.delete(key);
    this.closed = this.closed.filter((c) => c.key !== key); // killed: nothing to reopen
    const forgotten = [this.layout.runs, this.layout.docker, this.layout.uploads, this.layout.cards, this.layout.titles, this.layout.sizes, this.layout.tileAccounts].some((m) => key in m);
    if (forgotten || this.layout.minimized.includes(key)) {
      this.forgetKey(key);
      this.save();
    }
  }

  /** What desk kept in the layout for a tile's key (the caller saves). */
  private forgetKey(key: string): void {
    delete this.layout.runs[key];
    delete this.layout.docker[key];
    delete this.layout.uploads[key];
    delete this.layout.cards[key];
    delete this.layout.titles[key];
    delete this.layout.sizes[key];
    delete this.layout.tileAccounts[key];
    this.layout.minimized = this.layout.minimized.filter((k) => k !== key);
  }

  /** ⌘Y: the sessions running without a tile (closed with ⌘Q, or left from
   *  before), to open or kill. */
  private async showBackground(): Promise<void> {
    if (document.querySelector(".overlay")) return;
    const load = async (): Promise<BackgroundRow[]> => {
      const sessions = await api.listSessions();
      this.running = new Set(sessions.map((s) => keyOf(s)));
      this.renderChrome();
      return background(sessions, (key) => this.tiles.has(key)).map((s) => {
        const state = displayState(this.hook.get(s.slug)?.state);
        return { key: keyOf(s), name: s.path.split(/[\\/]/).pop() ?? s.path, label: agentLabel(s), path: s.path, state, stateLabel: t(`state.${state}`) };
      });
    };
    const kill = async (keys: string[]) => {
      for (const key of keys) await this.endSession(key);
    };
    const key = await backgroundBox(load, kill, keysIn("⌘⌫"));
    this.palette.refresh();
    this.renderChrome();
    if (key) await this.openTile(key);
  }

  private async onTileAction(tile: Tile, action: TileAction): Promise<void> {
    if (action === "focus") {
      // A click on a folded tile's header unfolds it.
      if (tile.isMinimized) this.toggleMinimized(tile.key);
      return this.setActive(tile.key, false);
    }
    if (action === "minimize") return this.toggleMinimized(tile.key);
    if (action === "close") return this.closeByUser(tile.key);
    if (action === "kill") return this.killSession(tile.key);
    if (action === "fullscreen") return this.toggleFullscreen(tile.key);
    if (action === "sub") return this.openSub(tile);
    if (action === "terminal") return this.openTerminal(tile.path);
    if (action === "run") return this.runInProject(tile.path);
    if (action === "branch") return this.switchBranch(tile.path);
    if (action === "account") return this.switchAccount(tile);
    if (action === "attached" && tile.ptyId !== null) {
      const slug = this.earlyExits.get(tile.ptyId);
      if (slug !== undefined) {
        this.earlyExits.delete(tile.ptyId);
        return this.onPtyExit({ id: tile.ptyId, slug });
      }
      return;
    }
    if (action === "color") {
      const next = ((this.layout.colors[tile.path] ?? 0) + 1) % PROJECT_COLORS.length;
      this.layout.colors[tile.path] = next;
      for (const t of this.tiles.values()) if (t.path === tile.path) t.setColor(PROJECT_COLORS[next]);
      this.renderCards();
      this.save();
    }
  }

  private async onPtyExit(e: PtyExit): Promise<void> {
    const tile = [...this.tiles.values()].find((t) => t.ptyId === e.id);
    if (!tile) {
      this.earlyExits.set(e.id, e.slug); // attach has not returned its id yet
      return;
    }
    const alive = (await api.listSessions()).some((s) => s.slug === e.slug);
    // The tile may have been closed or replaced while we waited.
    if (this.tiles.get(tile.key) !== tile || tile.ptyId !== e.id) return;
    if (alive) {
      await tile.attach(); // detached from outside (e.g. tmux detach-client): attach again
    } else {
      const lane = this.layout.lanes.findIndex((l) => l.includes(tile.key));
      const sessionId = this.hook.get(tile.slug)?.sessionId ?? null;
      this.running.delete(tile.key);
      this.closeTile(tile.key);
      this.sessionEnded(tile.key, lane);
      toast(t("app.sessionEnded", { name: tile.name }), {
        topic: "sessions",
        action: { label: t("notice.restore"), run: () => void this.reopen(tile.key, sessionId) },
      });
    }
  }

  /** A session ended on its own. Ending with others (a restart, tmux gone) it
   *  comes back at the next start; alone, it leaves the saved layout once it is
   *  clear no others follow, so desk going down meanwhile does not lose it. */
  private sessionEnded(key: string, lane: number): void {
    for (const p of this.endings.ended(key, lane, Date.now())) {
      if (!this.missing.some((m) => m.key === p.key)) this.missing.push(p);
    }
    this.save();
    window.setTimeout(() => {
      this.endings.settle(Date.now());
      this.save();
    }, ENDING_MS);
  }

  private setActive(key: string, focus: boolean): void {
    // A card showing one session at a time turns to this one.
    const project = this.projectOf(key);
    if (this.tabbed.has(project) && this.tabOf(project, this.tabbed.get(project)!) !== key) {
      this.layout.tabs[project] = key;
      this.save();
      this.render();
    }
    this.lastIn.set(project, key);
    this.seeTile(key);
    if (this.active !== key) {
      this.tiles.get(this.active ?? "")?.setActive(false);
      this.active = key;
      this.tiles.get(key)?.setActive(true);
      if (this.fullscreen && this.fullscreen !== key) this.toggleFullscreen(key);
      if (this.focusMode()) this.render(); // the newly active session moves to the middle
      this.side.projectChanged();
      this.gitWindow.projectChanged();
      this.uploadPanel.projectChanged();
      this.renderHere();
    }
    if (focus) this.tiles.get(key)?.focus();
  }

  /** ⌘1–9: the i-th session in the grid; on a full screen the i-th of the shown project. */
  private focusIndex(i: number): void {
    const key = this.numbered()[i];
    if (!key) return;
    if (this.tiles.get(key)?.isMinimized) this.toggleMinimized(key);
    this.setActive(key, true);
  }

  /** A name given by hand ("" clears it): kept in the layout, shown in the header and the rail. */
  private renameTile(key: string, name: string): void {
    const tile = this.tiles.get(key);
    if (name) this.layout.titles[key] = name;
    else delete this.layout.titles[key];
    // Claude's conversation is saved under the name (⌘S), or forgotten with it.
    const id = tile && this.conversationIn(tile);
    if (tile && id) this.layout.saved = setSaved(this.layout.saved, tile.path, id, name);
    // The name is the topic now, not what was suggested before it.
    if (tile) this.nameTopics.forget(tile.slug);
    tile?.setName(name);
    this.save();
    this.render();
  }

  /** Fold a tile to its header (a terminal that only prints logs), or unfold it. */
  private toggleMinimized(key?: string): void {
    const target = key ?? this.active;
    if (!target || !this.tiles.has(target)) return;
    const project = this.projectOf(target);
    const mates = L.flatten(this.layout.lanes).filter((k) => this.tiles.has(k) && this.projectOf(k) === project);
    const tabs = mates.length > 1 && this.layout.modes[project] === "tabs";
    this.layout.minimized = L.toggleFold(this.layout.minimized, target, mates, { tabbed: this.tabbed.has(project), tabs });
    const on = this.layout.minimized.includes(target);
    // A card back to its tabs shows the session that was unfolded.
    if (!on && tabs) this.layout.tabs[project] = target;
    if (this.fullscreen !== null && this.layout.minimized.includes(this.fullscreen)) this.toggleFullscreen(this.fullscreen);
    this.save();
    this.render();
  }

  private toggleFullscreen(key?: string): void {
    const target = key ?? this.active;
    if (target && this.fullscreen !== target && this.layout.minimized.includes(target)) {
      this.layout.minimized = this.layout.minimized.filter((k) => k !== target);
      this.save();
      this.render();
    }
    this.fullscreen = !target || this.fullscreen === target ? null : target;
    this.grid.classList.toggle("has-full", this.fullscreen !== null);
    for (const t of this.tiles.values()) t.el.classList.toggle("full", t.key === this.fullscreen);
    if (target) this.setActive(target, true);
    this.renumber();
    this.renderChrome();
    this.fitAll();
  }

  /**
   * The sessions ⌘1–9 go to, in order: every one in the grid; on a full screen
   * those of the shown project only, each project counting from 1 (⌘← / ⌘→
   * go to the other projects).
   */
  private numbered(): string[] {
    const keys = L.flatten(this.layout.lanes).filter((k) => this.tiles.has(k));
    if (this.fullscreen === null) return keys;
    const project = this.projectOf(this.fullscreen);
    return keys.filter((k) => this.projectOf(k) === project);
  }

  /** Each tile's number (header, tabs, bottom bar) as `numbered` counts it; on a full screen every project from 1. */
  private renumber(): void {
    const keys = L.flatten(this.layout.lanes).filter((k) => this.tiles.has(k));
    const count = new Map<string, number>();
    keys.forEach((k, i) => {
      const project = this.projectOf(k);
      const n = this.fullscreen === null ? i + 1 : (count.get(project) ?? 0) + 1;
      count.set(project, n);
      this.tiles.get(k)!.update({ index: n });
    });
    this.renderHere();
  }

  /** ⌘← / ⌘→: the project before or after the active one, in the grid's order (no wrapping round). */
  private stepProject(step: -1 | 1): void {
    const projects = this.projectOrder();
    const at = this.active ? projects.indexOf(this.projectOf(this.active)) : -1;
    const next = projects[at < 0 ? 0 : at + step];
    if (next !== undefined) this.showProject(next);
  }

  /** Open projects in the grid's order (lane by lane, top to bottom), as the strip shows them. */
  private projectOrder(): string[] {
    const keys = L.flatten(this.layout.lanes).filter((k) => this.tiles.has(k));
    return L.groups(keys, this.projectOf).map((g) => this.projectOf(g[0]));
  }

  /**
   * The tabs above a fullscreen tile, in ⌘1–9 order; the fullscreen one stands
   * out. One per session, or (stripProjects) one per project with the shown
   * project's sessions in a second row, as in a card showing tabs.
   */
  private renderStrip(): void {
    const tiles = L.flatten(this.layout.lanes)
      .map((k) => this.tiles.get(k))
      .filter((t): t is Tile => t !== undefined);
    this.strip.hidden = this.fullscreen === null || tiles.length < 2;
    if (this.strip.hidden) return this.strip.replaceChildren();
    const grouped = this.layout.stripProjects;
    const dragged = (id: string) => (this.stripDrag?.has(id) ? " dragging" : "");
    const color = (project: string) => projectColor(project, this.layout.colors);
    const toggle = `<button class="strip-mode${grouped ? " sel" : ""}" data-strip-mode title="${escapeHtml(t(grouped ? "strip.flat" : "strip.projects"))}">${MODE_ICONS.tabs}</button>`;
    const shown = this.projectOf(this.fullscreen!);
    if (!grouped) {
      // Each project counts from 1; ⌘1–9 reach the shown one's, the others' numbers are faint.
      const tabs = tiles.map((t) => {
        const s = t.summary();
        const other = this.projectOf(t.key) !== shown ? " other" : "";
        return `<button class="strip-tab state-${t.state}${t.key === this.fullscreen ? " sel" : ""}${other}${dragged(t.key)}" data-key="${escapeHtml(t.key)}" title="${escapeHtml(t.path)}" style="--proj: ${color(this.projectOf(t.key))}">${stateMark()}<b>${escapeHtml(s.name)}</b> <span class="dim">${escapeHtml(s.label)}</span>${runningMark(t.running)}${stateTime(t)}${tabIndex(t)}</button>`;
      });
      this.strip.innerHTML = `<div class="strip-row">${tabs.join("")}${toggle}</div>`;
      return;
    }
    const cards = L.groups(
      tiles.map((t) => t.key),
      this.projectOf,
    ).map((keys) => ({ project: this.projectOf(keys[0]), tiles: keys.map((k) => this.tiles.get(k)!) }));
    // The projects next to the shown one say which key reaches them.
    const at = cards.findIndex((c) => c.project === shown);
    const keyTo = (i: number) => (i === at - 1 ? keyText("prevProject") : i === at + 1 ? keyText("nextProject") : "");
    const projects = cards.map(({ project, tiles: mine }, i) => {
      // The mark tells the most pressing state among the project's sessions.
      const first = pressing(mine)!;
      const state = first.state;
      const count = mine.length > 1 ? ` <span class="dim">${mine.length}</span>` : "";
      const hint = keyTo(i) ? `<span class="strip-idx">${escapeHtml(keyTo(i))}</span>` : "";
      return `<button class="strip-tab state-${state}${project === shown ? " sel" : ""}${dragged(project)}" data-project="${escapeHtml(project)}" title="${escapeHtml(project)}" style="--proj: ${color(project)}">${stateMark()}<b>${escapeHtml(this.cardName(project))}</b>${count}${stateTime(first)}${hint}</button>`;
    });
    const sessions = (cards.find((c) => c.project === shown)?.tiles ?? []).map((t) => cardTab(t, t.key === this.fullscreen, dragged(t.key)));
    this.strip.innerHTML = `<div class="strip-row">${projects.join("")}${toggle}</div><nav class="card-tabs strip-sessions" style="--proj: ${color(shown)}">${sessions.join("")}</nav>`;
  }

  /** The strip in one row of sessions, or by project: the terminal under it gets a new height. */
  private toggleStripProjects(): void {
    this.layout.stripProjects = !this.layout.stripProjects;
    this.save();
    this.renderStrip();
    this.fitAll();
  }

  /** A project's tab in the strip: its session active last, else its first. */
  private showProject(project: string): void {
    const keys = L.flatten(this.layout.lanes).filter((k) => this.tiles.has(k) && this.projectOf(k) === project);
    const last = this.lastIn.get(project);
    const key = last && keys.includes(last) ? last : keys[0];
    if (!key) return;
    if (this.fullscreen === null && this.tiles.get(key)?.isMinimized) this.toggleMinimized(key);
    this.setActive(key, true);
  }

  /**
   * Drag a tab of the strip along its row; the order is the layout's, so ⌘1–9
   * and the grid follow. A project's tab moves its whole card. A session moves
   * among its project's sessions; in the one-row strip, dragged past another
   * project, its whole card moves (a project's sessions stay together).
   */
  private dragStripTab(e: PointerEvent, tab: HTMLElement): void {
    if (this.locked) return;
    const id = (tab.dataset.key ?? tab.dataset.project)!;
    const row = tab.dataset.project !== undefined ? "projects" : tab.classList.contains("card-tab") ? "sessions" : "flat";
    const selector = { flat: ".strip-tab[data-key]", projects: ".strip-tab[data-project]", sessions: ".card-tab[data-key]" }[row];
    const project = row === "projects" ? id : this.projectOf(id);
    const of: L.ProjectOf = row === "flat" ? this.projectOf : row === "projects" ? (p) => p : () => project;
    const tile = row === "projects" ? undefined : this.tiles.get(id)?.summary();
    const sessionName = tile ? (row === "flat" ? `${tile.name} ${tile.label}` : tile.label) : "";
    const n = L.flatten(this.layout.lanes).filter((k) => this.tiles.has(k) && this.projectOf(k) === project).length;
    const cardName = n > 1 ? `${this.cardName(project)} · ${sessionsLabel(n)}` : this.cardName(project);
    const idOf = (el: HTMLElement) => (el.dataset.key ?? el.dataset.project)!;
    // The strip may be drawn again meanwhile (a session changes state): find the tabs on every move.
    const dim = (ids: string[]) => {
      this.stripDrag = new Set(ids);
      for (const el of this.strip.querySelectorAll<HTMLElement>(selector)) el.classList.toggle("dragging", this.stripDrag.has(idOf(el)));
    };
    let drop: L.TabDrop | null = null;
    watchDrag(e, {
      start: () => dim([id]),
      move: (ev) => {
        const tabs = [...this.strip.querySelectorAll<HTMLElement>(selector)];
        const ids = tabs.map(idOf);
        // Far above or below the strip: let go there and nothing moves.
        const r = this.strip.getBoundingClientRect();
        const near = tabs.length > 0 && ev.clientY > r.top - r.height && ev.clientY < r.bottom + r.height;
        drop = near ? L.tabDrop(ids, id, of, tabsAt(tabs, ev.clientX)) : null;
        const whole = drop?.kind === "card";
        dim(whole && row === "flat" ? ids.filter((k) => this.projectOf(k) === project) : [id]);
        label(whole || row === "projects" ? cardName : sessionName, ev);
        if (!drop) return mark(null);
        const end = drop.slot >= tabs.length;
        const b = tabs[end ? tabs.length - 1 : drop.slot].getBoundingClientRect();
        mark({ x: end ? b.right - 2 : Math.max(0, b.left - 1), y: b.top, w: 3, h: b.height });
      },
      drop: (ev) => {
        this.stripDrag = null;
        this.renderStrip();
        if (!ev || !drop) return;
        if (drop.kind === "session") this.moveSession(id, drop.before);
        else this.moveCardBefore(project, drop.before);
      },
    });
  }

  /** Put a session before `before` among its project's sessions (null: last). */
  private moveSession(key: string, before: string | null): void {
    const project = this.projectOf(key);
    const mates = L.flatten(this.layout.lanes).filter((k) => k !== key && this.projectOf(k) === project);
    const index = before === null ? mates.length : mates.indexOf(before);
    if (index < 0) return;
    this.layout.lanes = L.moveInGroup(this.layout.lanes, key, this.projectOf, index);
    this.changed();
  }

  /** Put a project's card before `before`'s in reading order (null: last); the grid keeps its columns. */
  private moveCardBefore(project: string, before: string | null): void {
    const old = this.layout.lanes;
    this.layout.lanes = L.reorderCard(old, project, this.projectOf, before);
    if (this.layout.lanes === old) return;
    // A card now in another lane takes a height like the cards that stayed there.
    const laneOf = (lanes: L.Lanes, p: string) => lanes.findIndex((l) => l.some((k) => this.projectOf(k) === p));
    const cards = L.groups(L.flatten(this.layout.lanes), this.projectOf).map((keys) => this.projectOf(keys[0]));
    const moved = new Set(cards.filter((p) => laneOf(old, p) !== laneOf(this.layout.lanes, p)));
    for (const p of moved) {
      const stayed = L.groups(this.layout.lanes[laneOf(this.layout.lanes, p)], this.projectOf).filter((keys) => !moved.has(this.projectOf(keys[0])));
      const heights = stayed.map((keys) => this.layout.heights[this.projectOf(keys[0])] ?? this.cardHeight(keys));
      if (heights.length) this.layout.heights[p] = average(heights);
      else delete this.layout.heights[p];
    }
    this.changed();
  }

  // ---- layout ------------------------------------------------------------

  /** Side panel open with several sessions: one in the middle, the rest in the rail. Not for the files window. */
  private focusMode(): boolean {
    return !this.filesWindow && this.side.isOpen && this.tiles.size > 1;
  }

  private render(): void {
    const focus = this.focusMode();
    this.layout.lanes = L.group(this.layout.lanes, this.projectOf);
    if (this.layout.autoLayout && !focus) ({ lanes: this.layout.lanes, widths: this.layout.widths } = L.prune(this.layout.lanes, this.layout.widths));
    this.layout.widths = this.layout.lanes.map((_, i) => (this.layout.widths[i] > 0 ? this.layout.widths[i] : 1));
    this.renumber();
    const shown = focus ? this.active ?? L.flatten(this.layout.lanes).find((k) => this.tiles.has(k)) : undefined;
    const lanes = shown ? [[shown]] : this.layout.lanes;
    if (shown) for (const t of this.tiles.values()) if (t.key !== shown) t.el.remove();
    this.tabbed.clear();
    const stacked: { card: HTMLElement; project: string; keys: string[]; open: number }[] = [];
    const grid: HTMLElement[] = [];
    lanes.forEach((paths, i) => {
      if (i > 0) grid.push(splitLine("v", () => this.changed()));
      const lane = (this.laneEls[i] ??= this.laneEl());
      lane.dataset.lane = String(i);
      if (shown) lane.style.flexGrow = "1";
      else sizable(lane, { get: () => this.layout.widths[i], set: (w) => (this.layout.widths[i] = w) });
      const body = lane.querySelector<HTMLElement>(".lane-body")!;
      const items: HTMLElement[] = [lane.querySelector<HTMLElement>(".hint")!];
      const open = paths.filter((p) => this.tiles.has(p));
      let unfoldedHere = 0;
      // Order inside the lane: one card per project, its sessions in their order.
      L.groups(open, this.projectOf).forEach((keys, j) => {
        if (j > 0) items.push(splitLine("h", () => this.changed()));
        const project = this.projectOf(keys[0]);
        const card = this.card(project);
        // Side by side with nothing unfolded, the card stacks its headers.
        const awake = keys.filter((k) => !this.layout.minimized.includes(k)).length;
        const mode: CardMode = shown ? "stack" : L.cardLayout(this.layout.modes[project] ?? "stack", keys.length, awake);
        const unfolded = this.fillCard(card, project, keys, mode, shown);
        if (mode === "stack" && unfolded > 1) stacked.push({ card, project, keys, open: unfolded });
        unfoldedHere += unfolded;
        items.push(card);
      });
      body.replaceChildren(...items);
      body.classList.toggle("empty", open.length === 0);
      // A lane of folded tiles only is a narrow strip with upright labels: its room
      // goes to the other lanes, and the lines between lanes skip it (flex-grow 0).
      const strip = !shown && open.length > 0 && unfoldedHere === 0;
      lane.classList.toggle("folded", strip);
      if (strip) lane.style.flexGrow = "0";
      grid.push(lane);
    });
    this.grid.replaceChildren(...grid);
    for (const [project, card] of this.cards) {
      if (!card.querySelector(".tile")) {
        card.remove();
        this.cards.delete(project);
      }
    }
    // Laid out: a card too low for its sessions one under another shows them as tabs.
    for (const c of stacked) {
      const height = c.card.querySelector(".card-body")!.getBoundingClientRect().height;
      if (height / c.open < TIGHT_PX) this.showTabs(c.card, c.project, c.keys, true);
    }
    this.renderRail(shown);
    this.renderCards();
    this.renderChrome();
    this.fitAll();
  }

  /** A card's tiles as its mode shows them; returns how many are unfolded. */
  private fillCard(card: HTMLElement, project: string, keys: string[], mode: CardMode, shown?: string): number {
    const multi = keys.length > 1;
    const body = card.querySelector<HTMLElement>(".card-body")!;
    const items: HTMLElement[] = [];
    let unfolded = 0;
    keys.forEach((k, i) => {
      const t = this.tiles.get(k)!;
      t.update({ grouped: multi });
      t.el.classList.remove("tab-hidden");
      // The one session in the middle (side panel open) always shows.
      const folded = k !== shown && mode !== "tabs" && this.layout.minimized.includes(k);
      t.setMinimized(folded);
      if (i > 0 && mode !== "tabs") items.push(splitLine(mode === "row" ? "v" : "h", () => this.changed()));
      sizable(t.el, { get: () => this.sessionSize(k), set: (w) => (this.layout.sizes[k] = w) });
      // Folded tiles take only their header.
      if (folded) t.el.style.flexGrow = "";
      else unfolded++;
      items.push(t.el);
    });
    body.replaceChildren(...items);
    card.classList.toggle("multi", multi);
    card.classList.remove("dragging");
    body.classList.toggle("row", multi && mode === "row");
    card.querySelectorAll<HTMLElement>("[data-mode]").forEach((b) => b.classList.toggle("sel", b.dataset.mode === mode));
    card.querySelector<HTMLElement>(".card-tabs")!.hidden = true;
    if (multi && mode === "tabs") {
      this.showTabs(card, project, keys, false);
      unfolded = 1;
    }
    // A card of folded tiles takes only its headers.
    if (unfolded) {
      card.style.flex = "";
      sizable(card, {
        get: () => this.layout.heights[project] ?? this.cardHeight(keys),
        set: (w) => (this.layout.heights[project] = w),
      });
    } else card.style.flex = "none";
    return unfolded;
  }

  /** One session of the card at a time, the others behind tabs above it. */
  private showTabs(card: HTMLElement, project: string, keys: string[], tight: boolean): void {
    const shown = this.tabOf(project, keys);
    for (const k of keys) {
      const t = this.tiles.get(k)!;
      t.el.classList.toggle("tab-hidden", k !== shown);
      if (k === shown) {
        t.setMinimized(false);
        t.el.style.flexGrow = "1";
      }
    }
    const body = card.querySelector(".card-body")!;
    body.classList.remove("row");
    body.querySelectorAll(":scope > .split").forEach((line) => line.remove());
    const bar = card.querySelector<HTMLElement>(".card-tabs")!;
    bar.hidden = false;
    bar.classList.toggle("tight", tight);
    this.tabbed.set(project, keys);
    this.renderTabs(project);
  }

  /** The tabs of a card showing one session at a time: state, name and ⌘1–9. */
  private renderTabs(project: string): void {
    const keys = this.tabbed.get(project);
    const bar = this.cards.get(project)?.querySelector<HTMLElement>(".card-tabs");
    if (!keys || !bar) return;
    const shown = this.tabOf(project, keys);
    const tabs = keys
      .map((k) => this.tiles.get(k))
      .filter((t): t is Tile => t !== undefined)
      .map((t) => cardTab(t, t.key === shown));
    const note = bar.classList.contains("tight") ? `<span class="card-tabs-note">${escapeHtml(t("card.tight"))}</span>` : "";
    bar.innerHTML = tabs.join("") + note;
  }

  /** The session a card in tabs shows: the one picked last, else its first. */
  private tabOf(project: string, keys: string[]): string {
    const picked = this.layout.tabs[project];
    return picked && keys.includes(picked) ? picked : keys[0];
  }

  /** Room of a session in its card: as resized, else 1 for an agent and less for a shell or command. */
  private sessionSize(key: string): number {
    const size = this.layout.sizes[key];
    if (size > 0) return size;
    return ["shell", "run", "docker", "upload"].includes(parseKey(key).agent) ? AUX_SIZE : 1;
  }

  /** A card's height until it is resized: what its unfolded sessions need. */
  private cardHeight(keys: string[]): number {
    const open = keys.filter((k) => !this.layout.minimized.includes(k));
    return open.reduce((sum, k) => sum + this.sessionSize(k), 0) || 1;
  }

  /** Put a newly opened session in the layout; nothing already open moves. */
  private place(key: string): void {
    const project = this.projectOf(key);
    const mates = L.flatten(this.layout.lanes).filter((k) => k !== key && this.projectOf(k) === project);
    // It takes room from its own card only: the card keeps the height it has now.
    if (mates.length && this.layout.heights[project] === undefined) this.layout.heights[project] = this.cardHeight(mates);
    if (mates.length && this.layout.modes[project] === "tabs") this.layout.tabs[project] = key;
    const before = this.layout.lanes.length;
    this.layout.lanes = this.layout.autoLayout
      ? L.place(this.layout.lanes, key, this.projectOf, this.maxLanes())
      : L.add(this.layout.lanes, key, this.projectOf);
    if (this.layout.lanes.length > before) this.layout.widths.push(average(this.layout.widths));
  }

  /** How many lanes of a readable width fit the window. */
  private maxLanes(): number {
    const width = this.grid.clientWidth || window.innerWidth;
    return Math.max(1, Math.min(L.AUTO.maxColumns, Math.floor(width / L.AUTO.minWidth)));
  }

  /** ⌘L: lay every card out once by the window and the sessions; then it is yours again. */
  private arrange(): void {
    if (this.focusMode() || !this.tiles.size) return;
    const grid = this.grid.getBoundingClientRect();
    this.layout.lanes = L.autoLanes(this.layout.lanes, this.projectOf, grid.width || window.innerWidth, grid.height || window.innerHeight);
    this.layout.widths = this.layout.lanes.map(() => 1);
    this.layout.heights = {};
    this.changed();
    toast(t("app.arranged", { n: this.layout.lanes.length }), { kind: "ok", topic: "projects" });
  }

  private setMode(project: string, mode: CardMode): void {
    if (mode === "stack") delete this.layout.modes[project];
    else this.layout.modes[project] = mode;
    this.changed();
  }

  // ---- dragging cards and tiles --------------------------------------------

  private canDrag(): boolean {
    return !this.focusMode() && this.fullscreen === null && !this.locked;
  }

  /** Drag a project's card: between cards, or to a lane's side for a lane of its own. */
  private dragCard(e: PointerEvent, project: string): void {
    if (!this.canDrag()) return;
    const card = this.cards.get(project);
    const name = this.cardName(project);
    let target: CardDrop | null = null;
    watchDrag(e, {
      start: () => card?.classList.add("dragging"),
      move: (ev) => {
        target = this.cardDrop(ev, project);
        mark(target?.box ?? null, target?.zone);
        label(target ? `${name} → ${target.label}` : name, ev);
      },
      drop: (ev) => {
        card?.classList.remove("dragging");
        if (ev && target) this.moveCard(project, target);
      },
    });
  }

  private cardDrop(ev: PointerEvent, project: string): CardDrop | null {
    for (const lane of this.grid.querySelectorAll<HTMLElement>(":scope > .lane")) {
      const r = lane.getBoundingClientRect();
      if (ev.clientX < r.left - 3 || ev.clientX > r.right + 3 || ev.clientY < r.top || ev.clientY > r.bottom) continue;
      const at = Number(lane.dataset.lane);
      const cards = [...lane.querySelectorAll<HTMLElement>(":scope > .lane-body > .card")];
      const others = cards.filter((c) => c !== this.cards.get(project));
      // Its own lane already: a new lane would change nothing.
      const alone = cards.length === 1 && !others.length;
      const room = this.layout.lanes.length < MAX_LANES && !alone;
      const newLane = t("drag.newLane");
      if (room && ev.clientX < r.left + EDGE_PX) return { lane: at, index: -1, box: { x: r.left - 1, y: r.top, w: 3, h: r.height }, label: newLane };
      if (room && ev.clientX > r.right - EDGE_PX) return { lane: at + 1, index: -1, box: { x: r.right - 2, y: r.top, w: 3, h: r.height }, label: newLane };
      const where = t("drag.lane", { n: at + 1 });
      if (!others.length) return { lane: at, index: 0, box: { x: r.left + 4, y: r.top + 4, w: r.width - 8, h: r.height - 8 }, zone: true, label: where };
      let index = others.findIndex((c) => {
        const cr = c.getBoundingClientRect();
        return ev.clientY < cr.top + cr.height / 2;
      });
      if (index < 0) index = others.length;
      const y = index < others.length ? others[index].getBoundingClientRect().top - 1 : others[others.length - 1].getBoundingClientRect().bottom - 2;
      return { lane: at, index, box: { x: r.left + 4, y, w: r.width - 8, h: 3 }, label: where };
    }
    return null;
  }

  private moveCard(project: string, to: CardDrop): void {
    const from = this.layout.lanes.findIndex((l) => l.some((k) => this.projectOf(k) === project));
    if (to.index < 0) {
      this.layout.lanes = L.moveGroupToNewLane(this.layout.lanes, project, this.projectOf, to.lane);
      this.layout.widths.splice(to.lane, 0, average(this.layout.widths));
      delete this.layout.heights[project];
    } else {
      // In another lane it takes a height like the cards already there.
      if (to.lane !== from) {
        const cards = L.groups(this.layout.lanes[to.lane], this.projectOf);
        const heights = cards.map((keys) => this.layout.heights[this.projectOf(keys[0])] ?? this.cardHeight(keys));
        if (heights.length) this.layout.heights[project] = average(heights);
        else delete this.layout.heights[project];
      }
      this.layout.lanes = L.moveGroup(this.layout.lanes, project, this.projectOf, to.lane, to.index);
    }
    this.changed();
    const first = L.flatten(this.layout.lanes).find((k) => this.projectOf(k) === project);
    if (first) this.setActive(first, true);
  }

  /** Drag a tile's header: a lone tile moves its card, others change places inside their card. */
  private dragTile(e: PointerEvent, key: string): void {
    const project = this.projectOf(key);
    const mates = L.flatten(this.layout.lanes).filter((k) => this.projectOf(k) === project);
    if (mates.length < 2) return this.dragCard(e, project);
    if (!this.canDrag()) return;
    const card = this.cards.get(project)!;
    const tabs = this.tabbed.has(project);
    const across = tabs || this.layout.modes[project] === "row";
    const el = () => (tabs ? card.querySelector<HTMLElement>(`.card-tab[data-key="${CSS.escape(key)}"]`) : this.tiles.get(key)?.el) ?? null;
    const name = this.tiles.get(key)?.summary().label ?? "";
    let index: number | null = null;
    watchDrag(e, {
      start: () => el()?.classList.add("dragging"),
      move: (ev) => {
        index = null;
        const r = card.getBoundingClientRect();
        if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) {
          mark(null);
          return label(t("drag.staysInCard"), ev);
        }
        const items = [...card.querySelectorAll<HTMLElement>(tabs ? ".card-tab" : ":scope > .card-body > .tile")].filter((x) => x !== el());
        if (!items.length) return;
        let i = items.findIndex((x) => {
          const b = x.getBoundingClientRect();
          return across ? ev.clientX < b.left + b.width / 2 : ev.clientY < b.top + b.height / 2;
        });
        if (i < 0) i = items.length;
        const b = items[Math.min(i, items.length - 1)].getBoundingClientRect();
        const end = i >= items.length;
        mark(across ? { x: (end ? b.right : b.left) - 1, y: b.top, w: 3, h: b.height } : { x: b.left + 2, y: (end ? b.bottom : b.top) - 1, w: b.width - 4, h: 3 });
        label(name, ev);
        index = i;
      },
      drop: (ev) => {
        el()?.classList.remove("dragging");
        if (!ev || index === null) return;
        this.layout.lanes = L.moveInGroup(this.layout.lanes, key, this.projectOf, index);
        this.changed();
      },
    });
  }

  private cardName(project: string): string {
    const own = [...this.tiles.values()].find((t) => t.path === project);
    return own?.name ?? project.split(/[\\/]/).filter(Boolean).pop() ?? project;
  }

  /** Mini cards of the sessions not in the middle (side panel open). */
  private renderRail(shown?: string): void {
    this.rail.hidden = !shown;
    clearInterval(this.railTimer);
    if (!shown) return this.rail.replaceChildren();
    const cards = L.flatten(this.layout.lanes)
      .filter((k) => k !== shown)
      .map((k) => this.tiles.get(k))
      .filter((t): t is Tile => t !== undefined)
      .map((t) => {
        const s = t.summary();
        const lines = t.snapshot().map((l) => `<div class="mini-line">${escapeHtml(l)}</div>`).join("");
        return `<div class="mini state-${t.state}" data-key="${escapeHtml(t.key)}" style="--proj: ${projectColor(this.projectOf(t.key), this.layout.colors)}">
          <div class="mini-head">${stateMark()}<b>${escapeHtml(s.name)}</b> <span class="dim">${escapeHtml(s.label)}</span>${
            s.state ? ` <span class="mini-state">${escapeHtml(s.state)}</span>${timeHtml(t.state, t.since, Date.now() / 1000)}` : ""
          }${t.index > 0 && t.index < 10 ? `<span class="mini-idx">${shortcut(`⌘${t.index}`)}</span>` : ""}</div>${lines}</div>`;
      });
    this.rail.innerHTML = cards.join("");
    // Their terminals keep running out of sight: refresh what the cards show.
    this.railTimer = window.setInterval(() => this.renderRail(this.focusMode() ? shown : undefined), 1500);
  }

  private railTimer: number | undefined;

  private card(project: string): HTMLElement {
    let card = this.cards.get(project);
    if (card) return card;
    card = document.createElement("div");
    card.className = "card";
    card.dataset.project = project;
    card.innerHTML = `
      <header class="card-head">
        <span class="dot"></span><span class="card-title"></span>
        <span class="modes">${(["stack", "row", "tabs"] as const).map((m) => `<button data-mode="${m}">${MODE_ICONS[m]}</button>`).join("")}</span>
        <span class="actions"><button data-a="sub">+</button><button data-a="terminal">›_</button><button data-a="run">▶</button></span>
      </header>
      <nav class="card-tabs" hidden></nav>
      <div class="card-body"></div>`;
    const head = card.querySelector<HTMLElement>(".card-head")!;
    cardTitles(head);
    const first = () => {
      const tiles = [...this.tiles.values()].filter((t) => this.projectOf(t.key) === project);
      return tiles.find((t) => t.path === project) ?? tiles[0];
    };
    head.addEventListener("pointerdown", (e) => {
      if (!(e.target as HTMLElement).closest("button")) this.dragCard(e, project);
    });
    head.addEventListener("click", (e) => {
      const t = first();
      if (!t) return;
      const target = e.target as HTMLElement;
      const mode = target.closest<HTMLElement>("[data-mode]")?.dataset.mode as CardMode | undefined;
      if (mode) return this.setMode(project, mode);
      const a = target.closest<HTMLElement>("[data-a]")?.dataset.a;
      if (a === "sub") void this.openSub(t);
      else if (a === "terminal") void this.openTerminal(project);
      else if (a === "branch") void this.switchBranch(project);
      else if (a === "run") void this.runInProject(project);
      else this.setActive(t.key, true);
    });
    const tabs = card.querySelector<HTMLElement>(".card-tabs")!;
    tabs.addEventListener("pointerdown", (e) => {
      const key = (e.target as HTMLElement).closest<HTMLElement>("[data-key]")?.dataset.key;
      if (key) this.dragTile(e, key);
    });
    tabs.addEventListener("click", (e) => {
      const key = (e.target as HTMLElement).closest<HTMLElement>("[data-key]")?.dataset.key;
      if (key) this.setActive(key, true);
    });
    this.cards.set(project, card);
    return card;
  }

  /** Card headers: project color, name, branch and how many sessions it holds. */
  private renderCards(): void {
    for (const [project, card] of this.cards) {
      const tiles = [...this.tiles.values()].filter((t) => this.projectOf(t.key) === project);
      if (!tiles.length) continue;
      card.style.setProperty("--proj", projectColor(project, this.layout.colors));
      const own = tiles.find((t) => t.path === project);
      const name = this.cardName(project);
      const parts = [
        `<b>${escapeHtml(name)}</b>`,
        own?.branch ? `<span class="branch" data-a="branch" title="${t("common.changeBranch")}">${escapeHtml(own.branch)}</span>` : "",
        `<span class="dim">${sessionsLabel(tiles.length)}</span>`,
      ].filter(Boolean);
      const title = card.querySelector<HTMLElement>(".card-title")!;
      title.innerHTML = parts.join(`<span class="sep"> · </span>`);
      title.title = project;
    }
  }

  /** Labels built once (side panel, tiles, cards, lanes) in the language Options just set. */
  private relabel(): void {
    // The side panel too while the files window has it (its Find in Files popup is here).
    this.sidePanel.relabel();
    this.filesWindow?.relabel();
    for (const tile of this.tiles.values()) tile.relabel();
    for (const card of this.cards.values()) cardTitles(card.querySelector<HTMLElement>(".card-head")!);
    for (const lane of this.laneEls) lane.querySelector(".hint")!.textContent = laneHint();
    this.render();
  }

  // ---- files panel: at the side or in its own window ----------------------

  /** Folder of the active session's project, if any (what the files panel follows). */
  private activeProject(): string | null {
    return this.active ? this.projectOf(this.active) : null;
  }

  /** Options changed something the files and git windows show. */
  private settingsChanged(): void {
    this.filesWindow?.settingsChanged();
    this.gitWindow.settingsChanged();
  }

  /** The panel's @: text typed into the active session. */
  private typeIntoActive(text: string): void {
    const tile = this.tiles.get(this.active ?? "");
    if (tile) tile.type(text);
    else toast(t("app.pickSessionFirst"));
  }

  /** What the files window follows from Options. */
  private filesSettings(): FilesSettings {
    const l = this.layout;
    return {
      browser: l.browser,
      linkClick: l.linkClick,
      fileEditor: l.fileEditor,
      externalEditors: l.externalEditors,
      language: l.language,
      theme: l.theme,
      uiScale: l.uiScale,
      keys: l.keys,
      treeLeft: l.treeLeft,
    };
  }

  private newFilesWindow(): FilesWindowPanel {
    return new FilesWindowPanel({
      project: () => this.activeProject(),
      settings: () => this.filesSettings(),
      insert: (text) => this.typeIntoActive(text),
      terminal: (path) => void this.openTerminal(path),
      changed: () => this.renderChrome(), // the folder's pressed state
    });
  }

  /** `panel` is the one desk drives from now on (and the one terminal links reach). */
  private usePanel(panel: Panel): void {
    this.side.el.replaceWith(panel.el);
    this.side = panel;
    this.filesWindow = panel instanceof FilesWindowPanel ? panel : null;
    setCurrentPanel(panel);
  }

  /**
   * Options: the files panel at the side or in its own window, at once. On:
   * the side panel's edit is saved first (a failed save keeps everything as
   * it was), then the panel and its native page close and the window shows
   * what the panel showed. Off: the files window saves its edit first
   * (`release`: a failed save or no answer keeps the mode), then it closes
   * for good and the side panel shows what it showed.
   */
  private async setFilesWindow(on: boolean): Promise<void> {
    if (this.switchingPanel || on === (this.filesWindow !== null)) return;
    this.switchingPanel = true;
    try {
      const from = this.filesWindow;
      const to: Panel = on ? this.newFilesWindow() : this.sidePanel;
      // Either way the edit is saved first; a failed save keeps the mode.
      // No reload of the side panel's page: it closes right after.
      const stop = from ? () => from.release() : () => this.sidePanel.stopEditing(false);
      // Locked while the save was asked: nothing opens under the lock screen.
      if (await switchPanel(this.side, to, stop, (p) => this.usePanel(p), () => !this.locked)) {
        this.layout.filesWindow = on;
        this.save();
        this.render(); // the grid's width and the folder's state
      } else if (on) {
        await to.handOver(); // the stand-in made for nothing stops listening
      }
    } finally {
      this.switchingPanel = false;
    }
    if (this.settings.isOpen) this.settings.render();
  }

  private tileAt(target: EventTarget | null): Tile | undefined {
    const key = (target as HTMLElement | null)?.closest?.<HTMLElement>(".tile[data-key]")?.dataset.key;
    return key ? this.tiles.get(key) : undefined;
  }

  /** Files dropped on a terminal: their paths typed into it, as Terminal and iTerm do. */
  private async dropFiles(tile: Tile): Promise<void> {
    const paths = await api.droppedPaths().catch(() => []);
    if (!paths.length) return toast(t("app.dropUnsupported"));
    const text = dropped(paths);
    if (!text) return toast(t("side.unsafePath"), { kind: "warn" });
    this.setActive(tile.key, true);
    tile.paste(text);
  }

  private laneEl(): HTMLElement {
    const lane = document.createElement("div");
    lane.className = "lane";
    lane.innerHTML = `<div class="lane-body"><div class="hint">${laneHint()}</div></div>`;
    return lane;
  }

  /** Terminal font size for every tile (8–24 px). */
  private setFontSize(px: number): void {
    const size = Math.min(24, Math.max(8, Math.round(px * 2) / 2));
    this.layout.fontSize = size;
    setTerminalFontSize(size);
    for (const t of this.tiles.values()) t.setFontSize(size);
    this.save();
    this.settings.render();
  }

  /** Window and terminal colors from the chosen theme. */
  private applyTheme(): void {
    const theme = themeById(this.layout.theme);
    applyTheme(theme);
    const term = terminalTheme(theme);
    setTerminalTheme(term);
    for (const t of this.tiles.values()) t.setTheme(term);
  }

  private changed(): void {
    this.render();
    this.save();
  }

  private saveTimer: number | undefined;
  private save(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.persist(), 150);
  }

  /** Write layout.json; tiles kept though not open (see `missing`, Endings) keep their place. */
  private persist(): Promise<void> {
    const lanes = L.clone(this.layout.lanes);
    for (const m of [...this.missing, ...this.endings.held]) {
      if (!L.contains(lanes, m.key)) lanes[Math.min(Math.max(m.lane, 0), lanes.length - 1)].push(m.key);
    }
    return api.saveLayout({ ...this.layout, lanes }).catch((err) => toast(t("app.saveLayoutError", { err: String(err) }), { kind: "error" }));
  }

  /** Save right away (Rust reads custom agents from the file) and refresh the agent list. */
  private async saveNow(): Promise<void> {
    clearTimeout(this.saveTimer);
    await this.persist();
    this.agents = await api.listAgents();
  }

  private fitAll(): void {
    for (const t of this.tiles.values()) t.queueFit();
  }

  private toggleAutostart(key: string): void {
    const a = this.layout.autostart;
    this.layout.autostart = a.includes(key) ? a.filter((k) => k !== key) : [...a, key];
    this.save();
    this.palette.refresh();
    this.settings.render();
  }

  private async addFolder(): Promise<void> {
    const picked = await openDialog({ directory: true, multiple: false, defaultPath: this.home });
    if (typeof picked !== "string") return;
    if (!this.layout.extraFolders.includes(picked)) this.layout.extraFolders.push(picked);
    this.projectCache = null;
    this.save();
    if (!this.settings.isOpen) await this.openTile(picked);
  }

  private async newProject(agent: string, name?: string): Promise<void> {
    if (this.creatingProject) return; // ⌘N again while the dialog is up
    this.creatingProject = true;
    try {
      await this.createProject(agent, name);
    } finally {
      this.creatingProject = false;
    }
  }

  private async createProject(agent: string, name?: string): Promise<void> {
    const parent = this.layout.projectsDir ?? this.projectsDir;
    const pick = async () => {
      const p = await openDialog({ directory: true, multiple: false, defaultPath: parent });
      return typeof p === "string" ? p : null;
    };
    let local = new Set<string>();
    void this.projects().then((ps) => (local = new Set(ps.map((p) => p.name.toLowerCase()))));
    const isLocal = (folder: string) => local.has(folder.toLowerCase());
    // A list older than a minute is asked for again: the repo may be the one made a moment ago.
    const req = await newProjectBox(parent, pick, agent, { name, repos: this.repos(60_000), isLocal });
    if (!req) return;
    if (req.repo) toast(t("app.cloning", { repo: req.repo }), { topic: "projects" });
    await this.adoptProject(req.parent, agent, () =>
      req.repo ? api.cloneProject(req.parent, req.name, req.repo) : api.createProject(req.parent, req.name, req.git),
    );
  }

  /** ⌘P on a GitHub repo: clone it into the projects folder and open it. */
  private async cloneRepo(repo: GithubRepo, agent: string): Promise<void> {
    const parent = this.layout.projectsDir ?? this.projectsDir;
    toast(t("app.cloning", { repo: repo.fullName }), { topic: "projects" });
    await this.adoptProject(parent, agent, () => api.cloneProject(parent, repoName(repo), repo.fullName));
  }

  /** Make a project folder in `parent`, remember it and open its tile. */
  private async adoptProject(parent: string, agent: string, make: () => Promise<string>): Promise<void> {
    try {
      const path = await make();
      this.layout.projectsDir = parent;
      if (!this.layout.extraFolders.includes(path)) this.layout.extraFolders.push(path);
      this.projectCache = null;
      this.save();
      await this.openTile(keyOf({ path, agent, instance: 0 }));
    } catch (err) {
      toast(t("app.newProjectError", { err: String(err) }), { kind: "error", topic: "projects" });
    }
  }

  /** GitHub repos to clone, asked for again once older than `maxAgeMs` (one
   *  question at a time: a list on its way counts as new). */
  private repos(maxAgeMs = 5 * 60_000): Promise<GithubRepo[]> {
    if (!this.githubRepos || Date.now() - this.githubRepos.at > maxAgeMs) {
      const list = api.githubRepos();
      // Try again next time; a newer question already asked stays.
      list.catch(() => {
        if (this.githubRepos?.list === list) this.githubRepos = null;
      });
      this.githubRepos = { at: Date.now(), list };
    }
    return this.githubRepos.list;
  }

  /** A folder desk removed (a git worktree): nothing in the layout points at it any more. */
  /** ⌘P checks the worktrees (merged or not, then sizes): a card with a bar while it lasts. */
  private showCheck(step: CheckStep | null): void {
    this.checkStep = step;
    if (!step) {
      clearTimeout(this.checkTimer);
      this.checkTimer = undefined;
      this.checkCard?.done();
      this.checkCard = null;
    } else if (this.checkCard) this.checkCard.update(checkText(step), checkProgress(step));
    else
      this.checkTimer ??= setTimeout(() => {
        this.checkTimer = undefined;
        const now = this.checkStep;
        if (now) this.checkCard = progressToast(checkText(now), checkProgress(now));
      }, CHECK_CARD_MS);
  }

  /** A tile or a desk session works in this folder. */
  private inUse(path: string): boolean {
    return [...this.tiles.keys(), ...this.running].some((key) => parseKey(key).path === path);
  }

  /** "Pokaż zmiany" on a worktree refused for its changes: the question ⌘⌫ asks in the palette. */
  private async askToRemoveAgain(item: RemoveItem): Promise<void> {
    if (this.removals.has(item.path)) return;
    if (this.inUse(item.path)) return toast(t("palette.wtBusy"), { kind: "warn" });
    await confirmRemoval({ store: this.worktrees, removals: this.removals, ask: choiceBox }, [item], "", "one");
  }

  private forgetProject(path: string): void {
    this.layout.autostart = this.layout.autostart.filter((key) => parseKey(key).path !== path);
    delete this.layout.colors[path];
    this.projectCache = null;
    this.changed();
  }

  private projects(): Promise<Project[]> {
    if (!this.projectCache) {
      this.projectCache = api.listProjects(this.layout.extraFolders).catch((err) => {
        toast(t("app.discoveryError", { err: String(err) }), { kind: "error", topic: "projects" });
        this.projectCache = null;
        return [];
      });
      // Refresh in the background next time the palette opens.
      const cached = this.projectCache;
      setTimeout(() => {
        if (this.projectCache === cached) this.projectCache = null;
      }, 60_000);
    }
    return this.projectCache;
  }

  // ---- state -------------------------------------------------------------

  private async poll(): Promise<void> {
    const paths = [...new Set([...this.tiles.values()].map((t) => t.path))];
    const [infos, sessions] = await Promise.all([api.tileInfo(paths), api.listSessions()]);
    this.running = new Set(sessions.map((s) => keyOf(s)));
    const branch = new Map(infos.map((i) => [i.path, i.branch]));
    for (const tile of this.tiles.values()) {
      tile.update({ branch: branch.get(tile.path) ?? null, ...this.stateOf(tile.slug) });
    }
    if (Date.now() - this.usageAt >= USAGE_MS) await this.refreshUsage();
    this.renderCards();
    this.renderChrome();
  }

  /** Limits only for the harnesses that have a tile open. */
  private async refreshUsage(): Promise<void> {
    this.usageAt = Date.now();
    const agents = [...new Set([...this.tiles.values()].map((t) => t.agent))];
    this.usage = agents.length ? await api.usage(agents).catch(() => this.usage) : [];
  }

  private onHookState(s: SessionState): void {
    const before = this.hook.get(s.slug)?.state;
    this.hook.set(s.slug, s);
    const tile = [...this.tiles.values()].find((t) => t.slug === s.slug);
    // Finishing in the tile you are at is not news; anywhere else it is, until you look.
    const seen = !tile || (tile.key === this.active && document.hasFocus());
    this.shown.set(s.slug, advance(this.shown.get(s.slug), s, seen));
    if (!tile) return;
    tile.update(this.stateOf(s.slug));
    this.syncSaved(tile);
    void this.suggestName(tile, s);
    this.renderChrome();
    if (s.state === "waiting" && before !== "waiting" && this.layout.notifications && !document.hasFocus()) {
      sendNotification({ title: t("app.waitingNotice", { name: tile.name }), body: s.message ?? t("app.waitingBody") });
    }
  }

  /** A name for the tile after hook state `s` (name-suggest.ts): the first
   *  prompt of a conversation, or one that changes the topic. `opened`: the
   *  tile has just opened on a session already running. */
  private async suggestName(tile: Tile, s: SessionState, opened = false): Promise<void> {
    if (this.nameTopics.stale(tile.slug, s.sessionId)) tile.setSuggestion(null);
    const ask = nameAsk(s, tile, this.layout.nameSuggestions, opened);
    if (!ask) return;
    // A new tile shows nothing yet: what was suggested in its session before counts no more.
    if (opened) this.nameTopics.forget(tile.slug);
    const n = this.nameTopics.begin(tile.slug);
    const title = () => this.layout.titles[tile.key] ?? null;
    const found = await api.suggestTileName(ask.transcript, ask.prompt, title(), this.nameTopics.topic(tile.slug, ask.conversation)).catch(() => null);
    if (!this.nameTopics.current(tile.slug, n) || this.tiles.get(tile.key) !== tile || !this.layout.nameSuggestions) return;
    const name = this.nameTopics.take(tile.slug, ask, found, { conversation: this.conversationIn(tile), title: title() });
    if (name) tile.setSuggestion(name);
  }

  private async setDropdown(change: Parameters<SettingsContext["setDropdown"]>[0]): Promise<void> {
    const before = this.layout.dropdownHotkey;
    Object.assign(this.layout, change);
    // Rust reads the dropdown options from the file.
    clearTimeout(this.saveTimer);
    await this.persist();
    await api.dropdownApply().catch(async (err) => {
      toast(`Dropdown: ${err}`, { kind: "error" });
      if (change.dropdownHotkey === undefined) return;
      // Taken by another app: keep the one that works.
      this.layout.dropdownHotkey = before;
      await this.persist();
      await api.dropdownApply().catch(() => {});
    });
    this.renderChrome();
  }

  /** The padlock in the bottom bar: the dropdown stays down when another app takes the focus. */
  private pinHtml(): string {
    if (!this.layout.dropdown) return "";
    const pinned = !this.layout.dropdownAutohide;
    // An open shackle while it hides, a closed one while it stays.
    const shackle = pinned ? "M8 11V7a4 4 0 0 1 8 0v4" : "M8 11V7a4 4 0 0 1 7.75-1.4";
    return `<button class="pin${pinned ? " on" : ""}" data-pin title="${t(pinned ? "bottom.pinnedTitle" : "bottom.pinTitle")}" aria-pressed="${pinned}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="${shackle}"/></svg></button>`;
  }

  /** What the tile of session `slug` shows of its state. */
  private stateOf(slug: string): { state: TileState; since: number; about: string | null; running: string | null } {
    const shown = this.shown.get(slug);
    if (!shown) return { state: "starting", since: 0, about: null, running: null };
    return { state: shown.state, since: shown.since, about: shown.detail, running: shown.background > 0 ? (shown.running ?? "") : null };
  }

  /** The tile is looked at: what its session finished is no longer news. */
  private seeTile(key: string): void {
    const tile = this.tiles.get(key);
    const shown = tile && this.shown.get(tile.slug);
    if (!tile || shown?.state !== "done") return;
    this.shown.set(tile.slug, see(shown));
    tile.update(this.stateOf(tile.slug));
    this.renderChrome();
  }

  private renderChrome(): void {
    this.renderStrip();
    for (const project of this.tabbed.keys()) this.renderTabs(project);
    const states = [...this.tiles.values()].map((t) => t.state);
    const count = (s: string) => states.filter((x) => x === s).length;
    const waiting = count("waiting");
    // Docked: the window stays at the top (no drag), and in place of the
    // traffic lights the bar says how to put desk away or leave the dropdown.
    const drag = this.docked ? "" : " data-tauri-drag-region";
    this.top.toggleAttribute("data-tauri-drag-region", !this.docked);
    const hotkey = escapeHtml(hotkeyLabel(this.layout.dropdownHotkey || DEFAULT_HOTKEY()));
    const leave = this.docked
      ? `<button class="top-btn leave" data-top="leave" title="${t("top.leaveTitle", { hotkey })}">${t("top.leave")}</button>`
      : "";
    const hide = this.docked
      ? `<span class="dim"> · </span><span class="dropdown-hint" title="${t("top.hideTitle")}"><kbd>${hotkey}</kbd> ${t("top.hide")}</span>`
      : "";
    // No server left to show: the panel goes with its chip.
    if (this.layout.dockerHosts.length === 0 && this.dockerPanel.isOpen) this.dockerPanel.close();
    if (!this.uploadAvailable() && this.uploadPanel.isOpen) this.uploadPanel.close();
    this.top.innerHTML = `${leave}${brandHtml(this.version, drag)}${hide}<span class="dim"${drag}> · ${this.tiles.size} sessions</span>${this.backgroundHtml()}${
      waiting ? `<span class="waiting-pill"${drag}>${t("top.waiting", { n: waiting })}</span>` : ""
    }<span class="spacer"${drag}></span>${this.updateHtml()}${usageHtml(this.usage, Date.now(), (id) => {
      const a = this.layout.claudeAccounts.find((x) => x.id === id);
      return a ? { name: a.name, color: accountColor(this.layout, a.id) } : null;
    })}${thermalHtml(this.thermal, this.layout.thermalColors)}${dockerHtml(this.layout.dockerHosts.length > 0, this.dockerPanel.isOpen)}${uploadHtml(this.uploadAvailable(), this.uploadPanel.isOpen)}${gitHtml(this.gitWindow.isOpen)}${filesHtml(keyText("files"), this.side.filesShown)}${browserHtml(keysIn("⌘W"))}${coffeeHtml(this.coffee, PLATFORM)}${this.quitHtml()}${settingsHtml(keyText("settings"))}`;
    this.footer.innerHTML =
      `<span class="here" hidden></span><span class="hints">${hints()
        .map(([k, label]) => `<span><kbd>${k}</kbd> ${escapeHtml(label)}</span>`)
        .join("")}</span><span class="counts"><b>${this.tiles.size}</b> sessions · <span class="c-working">${count("working")} working</span> · <span class="c-waiting">${waiting} waiting</span>${count("done") ? ` · <span class="c-done">${count("done")} done</span>` : ""}${count("background") ? ` · <span class="c-background">${count("background")} background</span>` : ""} · ${count("idle")} idle</span><span class="notice-slot" data-notices-slot>${bellHtml(notices.state())}</span>${this.pinHtml()}`;
    this.renderHere();
    this.usagePopover.refresh();
    // The bar was drawn anew: the panel finds its chip again (or closes).
    this.cpuPopover.refresh();
  }

  /** The active session at the start of the bottom bar, in its project's color. */
  private renderHere(): void {
    const here = this.footer.querySelector<HTMLElement>(".here");
    const tile = this.tiles.get(this.active ?? "");
    if (!here) return;
    here.hidden = !tile;
    if (!tile) return;
    const s = tile.summary();
    const index = tile.index > 0 && tile.index < 10 ? `${tile.index} ` : "";
    here.textContent = `${index}${s.name} · ${s.label}`;
    here.title = t("bottom.here", { path: tile.path });
    here.style.setProperty("--proj", projectColor(this.projectOf(tile.key), this.layout.colors));
  }

  /** ⏻ at the end of the top bar while docked: the dropdown has no menu, and ⌘Q closes a tile. */
  private quitHtml(): string {
    if (!this.docked) return "";
    const keys = keyText("quit");
    return `<button class="top-btn quit" data-top="quit" title="${escapeHtml(t("top.quitTitle", { keys: keys ? ` (${keys})` : "" }))}">⏻</button>`;
  }

  /** In the top bar while sessions run without a tile: how many, and the way to them. */
  private backgroundHtml(): string {
    const n = [...this.running].filter((key) => !this.tiles.has(key)).length;
    if (!n) return "";
    const title = escapeHtml(t("top.backgroundTitle", { keys: keyText("background") }));
    return `<button class="top-btn background" data-top="background" title="${title}">${t("top.background", { n })}</button>`;
  }

  private async quit(): Promise<void> {
    // Uploads still sending would stop with their sessions: asked first, like ✕ on their tile.
    // That question is the quit's own: its ok stops them and quits, without the one below.
    const uploads = await this.runningUploads();
    const plan = quitPlan(uploads.map((u) => u.key));
    if (plan) {
      const details = uploads.map((u) => `${u.file} → ${u.host}`);
      if ((await choiceBox(plan.message, plan.okLabel, { cancelLabel: t("upload.back"), details })) !== "ok") return;
      for (const u of uploads) await this.endSession(u.key);
      await this.saveNow();
      await api.quitDesk().catch((err) => toast(String(err), { kind: "error" }));
      return;
    }
    const stay = !(this.tmuxMissing || PLATFORM === "windows");
    // What keeps running after desk is gone, by name; all of it can go too.
    const left = stay ? await api.listSessions().catch(() => []) : [];
    const answer = await choiceBox(t("top.quitConfirm", { sessions: t(stay ? "update.sessionsStay" : "update.sessionsEnd") }), t("top.quit"), {
      altLabel: left.length ? t("top.quitKill", { n: left.length }) : undefined,
      details: left.map((s) => `${s.path.split(/[\\/]/).pop() ?? s.path} · ${agentLabel(s)}`),
    });
    if (!answer) return;
    await this.saveNow();
    // The layout is saved first: the tiles come back on the next start, with new sessions.
    if (answer === "alt") await Promise.all(left.map((s) => api.killSession(s.slug).catch(() => {})));
    await api.quitDesk().catch((err) => toast(String(err), { kind: "error" }));
  }

  /** Upload sessions whose rsync still runs, with what each sends where. */
  private async runningUploads(): Promise<{ key: string; file: string; host: string }[]> {
    const sessions = (await api.listSessions().catch(() => [])).filter((s) => s.agent === "upload");
    // A failed check counts as running: asked about rather than stopped unasked.
    const running = await Promise.all(sessions.map((s) => api.uploadRunning(s.slug).catch(() => true)));
    return sessions
      .filter((_, i) => running[i])
      .map((s) => {
        const key = keyOf(s);
        const up = this.layout.uploads[key];
        return { key, file: up?.file ?? (s.path.split(/[\\/]/).pop() ?? s.path), host: up?.host ?? "" };
      });
  }

  // ---- updates -----------------------------------------------------------

  private async checkUpdateIfDue(): Promise<void> {
    const outcome = await this.updater.tick();
    if (outcome) await this.sayUpdate(outcome, false);
  }

  /** "Check now" in Options: says what came out, errors included. */
  private async checkUpdateNow(): Promise<void> {
    await this.sayUpdate(await this.updater.check(), true);
  }

  /** A notice for a version not announced yet; after "Check now" also for the
   *  rest. Options and the top bar show the outcome either way. */
  private async sayUpdate(o: UpdateOutcome, manual: boolean): Promise<void> {
    if (o.kind === "news") {
      const label = t(o.update.installable ? "update.install" : "update.openPage");
      return toast(t("update.news", { version: o.update.version }), { topic: "updates", action: { label, run: () => void this.installUpdate() } });
    }
    if (!manual) return;
    if (o.kind === "failed") toast(t("update.checkError", { err: o.error }), { kind: "error", topic: "updates" });
    else if (o.kind === "known") toast(t("update.waiting", { version: o.update.version }), { topic: "updates" });
    else toast(t("update.latest", { version: await getVersion() }), { topic: "updates" });
  }

  private updateHtml(): string {
    const u = this.updater.status.update;
    if (!u) return "";
    const title = u.installable ? t("update.installTitle") : t("update.openTitle");
    return `<button class="top-btn update" data-top="update" title="${title}">↑ ${escapeHtml(u.version)}</button>`;
  }

  private async installUpdate(): Promise<void> {
    const u = this.updater.status.update;
    if (!u) return;
    if (!u.installable) {
      return void api.openExternal(u.url, this.layout.browser).catch((err) => toast(t("update.error", { err: String(err) }), { kind: "error", topic: "updates" }));
    }
    const sessions =
      PLATFORM === "windows" ? t("update.sessionsEnd") : t("update.sessionsStay");
    if (!(await confirmBox(t("update.confirm", { version: u.version, sessions }), t("update.install"))))
      return;
    toast(t("update.downloading", { version: u.version }), { topic: "updates" });
    try {
      await api.updateInstall(u.version);
    } catch (err) {
      toast(t("update.error", { err: String(err) }), { kind: "error", topic: "updates" });
    }
  }

  // ---- temperature -------------------------------------------------------

  private onThermal(s: ThermalStatus): void {
    const prev = this.thermal;
    this.thermal = s;
    this.paintThermal();
    const msg = thermalToast(prev, s);
    if (!msg) return;
    toast(msg.text, { kind: msg.kind, topic: "thermal" });
    // An emergency stop matters even with desk out of sight.
    if (s.halted && !prev?.halted) sendNotification({ title: "desk", body: msg.text });
  }

  /** Only the chip (and its resume button): the whole bar is not redrawn every 5 s. Its panel follows. */
  private paintThermal(): void {
    const box = this.top.querySelector("[data-thermal]");
    const html = thermalHtml(this.thermal, this.layout.thermalColors);
    if (box) box.outerHTML = html;
    else if (html) this.renderChrome();
    this.cpuPopover.refresh();
  }

  /** The resume button after an emergency stop; Rust refuses while the CPU is still too hot. */
  private async resumeWork(): Promise<void> {
    try {
      this.onThermal(await api.thermalResume());
    } catch (err) {
      toast(String(err), { kind: "error", topic: "thermal" });
    }
  }

  // ---- coffee ------------------------------------------------------------

  private async cycleCoffee(): Promise<void> {
    const next: Record<CoffeeLevel, CoffeeLevel> = { off: "awake", awake: "lid", lid: "off" };
    try {
      this.coffee = await api.coffeeSet(next[this.coffee.level]);
    } catch (err) {
      toast(t("coffee.error", { err: String(err) }), { kind: "error", topic: "coffee" });
      if (next[this.coffee.level] === "lid") this.coffee = await api.coffeeSet("off").catch(() => this.coffee);
    }
    this.renderChrome();
  }

  private async restoreSleep(): Promise<void> {
    try {
      this.coffee = await api.coffeeRestore();
    } catch (err) {
      toast(t("coffee.sleepError", { err: String(err) }), { kind: "error", topic: "coffee" });
    }
    this.renderChrome();
  }

  private onCoffeeStopped(s: CoffeeStatus): void {
    this.coffee = s;
    this.renderChrome();
    if (s.stoppedBecause) {
      const msg = t("coffee.stopped", { reason: s.stoppedBecause });
      toast(msg, { kind: "warn", topic: "coffee" });
      sendNotification({ title: "desk", body: msg });
    }
  }

  // ---- lock --------------------------------------------------------------

  private async lock(): Promise<void> {
    try {
      await api.lockDesk();
    } catch (err) {
      toast(t("lock.error", { err: String(err) }), { kind: "error" });
      return;
    }
    this.palette.close();
    this.settings.close();
    if (this.coffee.level === "off") void this.cycleCoffee(); // keep the screen on while locked
    this.showLock();
  }

  private showLock(): void {
    this.locked = true;
    (document.activeElement as HTMLElement | null)?.blur();
    this.lockEl?.remove();
    this.lockEl = document.createElement("div");
    this.lockEl.className = "lock-screen";
    // Linux checks the account password typed here; macOS and Windows show their own dialog.
    const how = { mac: t("lock.touchId"), windows: "Windows Hello", linux: t("lock.password") }[PLATFORM];
    const field = PLATFORM === "linux" ? `<input type="password" class="lock-password" placeholder="${t("lock.password")}" autocomplete="current-password" />` : "";
    this.lockEl.innerHTML = `<div class="lock-box">${t("lock.locked")} ${field}<button data-unlock>${t("lock.unlock")} · ${how} <kbd>↵</kbd></button></div>`;
    this.lockEl.addEventListener("click", (e) => {
      if ((e.target as HTMLElement).closest("[data-unlock]")) void this.unlock();
    });
    document.body.appendChild(this.lockEl);
    this.lockEl.querySelector<HTMLInputElement>(".lock-password")?.focus();
  }

  private async unlock(): Promise<void> {
    const field = this.lockEl?.querySelector<HTMLInputElement>(".lock-password");
    try {
      await api.unlockDesk(field ? field.value : undefined);
    } catch (err) {
      toast(t("lock.failed", { err: String(err) }), { kind: "warn" });
      if (field) {
        field.value = "";
        field.focus();
      }
      return;
    }
    this.locked = false;
    this.lockEl?.remove();
    this.lockEl = null;
    if (this.active) this.setActive(this.active, true);
  }

  // ---- keys --------------------------------------------------------------

  private onKey(e: KeyboardEvent): void {
    if (this.locked) {
      // Nothing reaches the terminals; Enter unlocks. The password field (Linux) takes typing.
      if (isLockField(e.target)) {
        e.stopPropagation();
        if (e.key === "Enter" && e.type === "keydown") void this.unlock();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Enter" && e.type === "keydown") void this.unlock();
      return;
    }
    if (this.settings.isRecording) return; // the dropdown's new shortcut
    const action = actionFor(e);
    if (!action) return;
    // ⌘S in the side panel's editor saves the file there.
    if (action.type === "sessions" && (e.target as Element | null)?.closest?.(".cm-editor")) return;
    // ⌘← / ⌘→ in a text field (a name, the editor) go to the line's start or end.
    if (action.type === "project" && editsText(e.target)) return;
    const overlay = document.querySelector(".overlay");
    // ⇧⌘F in its own popup gives the input the focus again.
    const again = action.type === "findInFiles" && overlay?.classList.contains("find-overlay");
    if (overlay && !again && !["palette", "new", "settings", "close"].includes(action.type)) return; // e.g. ⌘↵ in the palette
    e.preventDefault();
    e.stopPropagation();
    this.run(action);
  }

  /** ⌘Q / ⌘⇧Q from desk's key monitor, under the same rules as a key press. */
  private onShortcut(type: "close" | "kill"): void {
    if (this.locked || this.settings.isRecording) return;
    // The monitor reports the keys: Options may have bound ⌘Q to another action.
    const action = actionFor({ key: "q", metaKey: true, shiftKey: type === "kill", altKey: false, ctrlKey: false });
    if (!action) return;
    const overlay = document.querySelector(".overlay") !== null;
    if (overlay && !["palette", "new", "settings", "close"].includes(action.type)) return;
    this.run(action);
  }

  private run(a: Action): void {
    switch (a.type) {
      case "palette":
        this.settings.close();
        void this.palette.show();
        break;
      case "new":
        this.settings.close();
        this.palette.close();
        void this.newProject("claude");
        break;
      case "settings":
        this.palette.close();
        void this.settings.toggle();
        break;
      case "quit":
        this.palette.close();
        this.settings.close();
        void this.quit();
        break;
      case "preview":
        this.side.toggle();
        break;
      case "font":
        this.setFontSize(a.step === 0 ? DEFAULT_FONT_SIZE : this.layout.fontSize + a.step);
        break;
      case "close":
        if (this.palette.isOpen) this.palette.close();
        else if (this.settings.isOpen) this.settings.close();
        else if (this.active) this.closeByUser(this.active);
        break;
      case "kill":
        if (this.active) void this.killSession(this.active);
        break;
      case "reopen":
        void this.reopenClosed();
        break;
      case "account": {
        const tile = this.tiles.get(this.active ?? "");
        if (!tile) {
          toast(t("app.pickTileFirst"));
          break;
        }
        void this.switchAccount(tile);
        break;
      }
      case "coffee":
        void this.cycleCoffee();
        break;
      case "lock":
        void this.lock();
        break;
      case "chat":
        void this.openChat();
        break;
      case "background":
        void this.showBackground();
        break;
      case "sessions": {
        const tile = this.tiles.get(this.active ?? "");
        if (!tile) {
          toast(t("app.pickTileFirst"));
          break;
        }
        void this.pickConversation(tile.path);
        break;
      }
      case "sub": {
        const t = this.tiles.get(this.active ?? "");
        if (t) void this.openSub(t);
        break;
      }
      case "terminal":
        void this.openTerminal(this.tiles.get(this.active ?? "")?.path ?? this.home);
        break;
      case "files":
        this.side.showFiles();
        break;
      case "editor": {
        const tile = this.tiles.get(this.active ?? "");
        if (!tile) {
          toast(t("app.pickTileFirst"));
          break;
        }
        void api.openFolderInEditor(tile.path).catch((err) => toast(String(err), { kind: "error" }));
        break;
      }
      case "search": {
        const tile = this.tiles.get(this.active ?? "");
        if (!tile) {
          toast(t("app.pickTileFirst"));
          break;
        }
        // A folded tile shows no terminal: unfold it first.
        if (tile.isMinimized) this.toggleMinimized(tile.key);
        tile.openSearch(seedText(tile.selectedText()));
        break;
      }
      case "findInFiles": {
        this.side.showFind(seedText(this.tiles.get(this.active ?? "")?.selectedText()));
        break;
      }
      case "docker":
        if (this.layout.dockerHosts.length > 0) this.dockerPanel.toggle();
        break;
      case "upload":
        if (this.uploadAvailable()) this.uploadPanel.toggle();
        break;
      case "run": {
        const tile = this.tiles.get(this.active ?? "");
        if (!tile) {
          toast(t("app.pickTileFirst"));
          break;
        }
        void this.runInProject(tile.path);
        break;
      }
      case "focus":
        this.focusIndex(a.index);
        break;
      case "project":
        this.stepProject(a.step);
        break;
      case "fullscreen":
        this.toggleFullscreen();
        break;
      case "minimize":
        this.toggleMinimized();
        break;
      case "arrange":
        this.arrange();
        break;
      case "exitFullscreen":
        if (this.fullscreen) this.toggleFullscreen(this.fullscreen);
        break;
    }
  }
}

/** The card header buttons' tooltips, in the current language. */
function cardTitles(head: HTMLElement): void {
  const titles: [string, string][] = [
    ["sub", t("card.sub")],
    ["terminal", t("tile.terminal")],
    ["run", t("tile.run")],
  ];
  for (const [a, title] of titles) head.querySelector<HTMLElement>(`[data-a="${a}"]`)!.title = title;
  for (const mode of ["stack", "row", "tabs"] as const) head.querySelector<HTMLElement>(`[data-mode="${mode}"]`)!.title = t(`card.${mode}`);
}

function laneHint(): string {
  return t("lane.hint", { keys: keysIn("⌘P") });
}

/** A session's state on its tab: the mark its state class draws. */
function stateMark(): string {
  return `<span class="st"></span>`;
}

/** How long a tab's state has lasted, while it is one to act on or to wait for. */
function stateTime(t: { state: TileState; since: number }): string {
  return t.state === "idle" ? "" : timeHtml(t.state, t.since, Date.now() / 1000);
}

/** A session's ⌘1–9 on its tab, when it has one. */
function tabIndex(t: Tile): string {
  return t.index > 0 && t.index < 10 ? `<span class="strip-idx">${shortcut(`⌘${t.index}`)}</span>` : "";
}

/** A session's tab in a card showing tabs (and in the strip's second row): state, name and ⌘1–9. */
function cardTab(t: Tile, sel: boolean, extra = ""): string {
  return `<button class="card-tab state-${t.state}${sel ? " sel" : ""}${extra}" data-key="${escapeHtml(t.key)}" title="${escapeHtml(t.path)}">${stateMark()}<span class="card-tab-name">${escapeHtml(t.summary().label)}</span>${runningMark(t.running)}${stateTime(t)}${tabIndex(t)}</button>`;
}

/** Where the pointer is along a row of tabs, counted in tabs (2.5: half way across the third). */
function tabsAt(tabs: HTMLElement[], x: number): number {
  for (let i = 0; i < tabs.length; i++) {
    const r = tabs[i].getBoundingClientRect();
    if (x < r.right) return i + Math.max(0, (x - r.left) / Math.max(1, r.width));
  }
  return tabs.length;
}

/** Where a dragged card lands: before the `index`-th card of `lane`, or in a new lane there (index -1). */
interface CardDrop {
  lane: number;
  index: number;
  box: Box;
  zone?: boolean;
  label: string;
}

/** An account in the picker: its name, and its folder when it has its own. */
function accountLabel(a: ClaudeAccount): string {
  return a.dir ? `${a.name} · ${a.dir}` : a.name;
}

function average(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 1;
}

/** The card header's mode buttons: sessions one under another, side by side, one at a time. */
const MODE_ICONS: Record<CardMode, string> = {
  stack: `<svg viewBox="0 0 12 12"><rect x="1.5" y="1.5" width="9" height="9" rx="1"/><path d="M1.5 6h9"/></svg>`,
  row: `<svg viewBox="0 0 12 12"><rect x="1.5" y="1.5" width="9" height="9" rx="1"/><path d="M6 1.5v9"/></svg>`,
  tabs: `<svg viewBox="0 0 12 12"><rect x="1.5" y="3.5" width="9" height="7" rx="1"/><path d="M1.5 3.5V1.5h4v2"/></svg>`,
};

async function ensureNotificationPermission(): Promise<void> {
  try {
    if (!(await isPermissionGranted())) await requestPermission();
  } catch {
    // Notifications are optional.
  }
}

/** A text field typed into (an input, the editor), not a terminal: its own keys win. */
function editsText(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement) || target.closest(".xterm")) return false;
  return target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
}

/** The lock screen's password field (Linux): the one input that works while locked. */
function isLockField(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.classList.contains("lock-password");
}
