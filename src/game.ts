import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Unsubscribe,
} from "firebase/firestore";
import { db, handleFirestoreError, OperationType } from "./firebase";

type ThemeName = "mud" | "dark";
type Lang = "en" | "te";
type SeatId = "red" | "yellow" | "blue" | "green";
type SurfaceKey = "mud" | "wood" | "brass";
type PlayerMode = "human" | "bot" | "off";
type BoardSize = 5 | 7;
type TokenId = "chinta" | "katte" | "rallu" | "gaju" | "coin";
type CoinStatus = "home" | "active" | "finished";
type GamePhase = "await_throw" | "await_move" | "ended";

interface Coin {
  id: string;
  num: number;
  playerId: SeatId;
  status: CoinStatus;
  routeIndex: number | null;
}

interface Player {
  id: SeatId;
  boardSlot: SeatId;
  name: string;
  token: TokenId;
  mode: PlayerMode;
  hasCaptured: boolean;
  cuts: number;
  coins: Coin[];
}

interface ThrowOutcome {
  steps: number;
  te: string;
  en: string;
  special: boolean;
  extraTurn: boolean;
}

interface LastThrow extends ThrowOutcome {
  shells: number[];
  openCount: number;
  busted: boolean;
}

interface GameState {
  mode: "local" | "online";
  size: BoardSize;
  surface: SurfaceKey;
  captureGate: boolean;
  exactFinish: boolean;
  activeOrder: SeatId[];
  slotToPlayer: Partial<Record<SeatId, SeatId>>;
  players: Partial<Record<SeatId, Player>>;
  turnIndex: number;
  turnNumber: number;
  phase: GamePhase;
  streakNum: number | null;
  streakCount: number;
  lastThrow: LastThrow | null;
  winnerId: SeatId | null;
  logs: string[];
}

interface SetupDraftEntry {
  name: string;
  token: TokenId;
  mode: PlayerMode;
}

interface LobbySlot {
  seatId: SeatId;
  name: string;
  token: TokenId;
  playerToken: string;
  isHost: boolean;
  connected: boolean;
  lastSeen: number;
}

interface SavedOnlineSession {
  isHost: boolean;
  roomCode: string;
  mySeatId: SeatId | null;
  name: string;
  token: TokenId;
  lobbySlots: Partial<Record<SeatId, LobbySlot>>;
  state: GameState | null;
  savedAt: number;
}

interface LegalMove {
  coinId: string;
  fromIdx: number;
  seq: number[];
  destIdx: number;
  destKey: string;
  wouldCut: boolean;
  wouldFinish: boolean;
}

interface LegalActions {
  canRelease: number;
  moves: LegalMove[];
}

interface LeaderboardEntry {
  name: string;
  games: number;
  wins: number;
  cuts: number;
}

let initialized = false;

export function initAshtaChamma(): void {
  if (initialized) return;
  initialized = true;

  /* =========================================================
     0. LANGUAGE (EN / TE) & THEME MANAGER
     ========================================================= */
  const THEME_KEY = "swamiverse_ac_theme_v1";
  const LANG_KEY = "swamiverse_ac_lang_v1";

  const I18N = {
    en: {
      brandTitle: "Ashta Chamma",
      brandSub: "5×5 & 7×7 • Local & Online",
      navHome: "🏠 Home",
      navSetup: "⚙ Setup",
      navOnline: "🌐 Online",
      navBoard: "🎲 Board",
      navLeaderboard: "🏆 Ranks",
      navRules: "📜 Rules",
      navRestart: "↻ Restart",
      btnBotTakeover: "🤖 Bot Turn",
      btnReconnect: "🔄 Reconnect",
      savedMatchTitle: "💾 Saved match",
      btnResume: "▶ Resume",
      btnDiscard: "✕ Discard",
      pillCowries: "4 Cowries",
      pillOnline: "Online",
      pillThemes: "Mud / Dark",
      homeTitle: "Play Ashta Chamma",
      homeSub: "Classic board. Physics cowries. Auto-save.",
      tile2PTitle: "⚔️ 2 Players",
      tile2PDesc: "Opposite sides",
      tileSoloTitle: "🤖 Solo vs 3 Bots",
      tileSoloDesc: "Quick AI match",
      tileSetupTitle: "⚙ Custom Setup",
      tileSetupDesc: "5×5 or 7×7, names & tokens",
      tileOnlineTitle: "🌐 Online Room",
      tileOnlineDesc: "6-letter code & auto-rejoin",
      entryRulesTitle: "Entry Rules",
      thCowries: "Roll",
      rollRow1: "Kannu (1)",
      rollRow23: "2 / 3",
      rollRow4: "Chemma (4)",
      rollRow8: "Ashta (8)",
      val1: "1 coin",
      val2: "2 coins",
      val4: "4 coins",
      val8: "8 (all)",
      valNone: "—",
      homeTips: "• 3× same special roll (1/4/8) skips turn.<br/>• Safe: X cells &amp; Center.",
      setupStep1: "1. Mode",
      btnBackHome: "← Home",
      mode5Title: "5×5 Classic",
      mode5Desc: "4 coins • 1→1, 4→2, 8→4",
      mode7Title: "7×7 Grand",
      mode7Desc: "8 coins • 1→1, 4→4, 8→8",
      setupStep2: "2. Players",
      setupPlayersHint: "2 players start opposite.",
      oppNoteText: "⚔️ 2 Players: opposite boxes",
      btnStartLocal: "▶ Start",
      btnQuick2P: "⚔️ 2P",
      btnQuickSolo: "🤖 1P vs 3 Bots",
      setupStep3: "3. Rules",
      lblSurface: "Tray Surface",
      lblSurfaceHint: "Bounce & friction",
      surfMud: "Mud (Med)",
      surfWood: "Wood (Crisp)",
      surfBrass: "Brass (High)",
      lblAutoRejoin: "Auto-Rejoin",
      lblAutoRejoinHint: "Resume after disconnect",
      lblCaptureGate: "Capture Gate",
      lblCaptureGateHint: "Cut once before inner lane",
      lblExactFinish: "Exact Finish",
      lblExactFinishHint: "Exact roll to enter center",
      onlineTitle: "🌐 Online Room",
      onlineSub: "Auto-saves & rejoins if disconnected.",
      phYourName: "Your name",
      phRoomCode: "CODE (K7M9P2)",
      btnCreateRoom: "＋ Create Room",
      btnJoinRoom: "Join",
      lblTurnSettings: "⚙ Custom TURN",
      lobbyTitle: "Lobby",
      lobbyEmpty: "Create a room or enter a code.",
      btnCopyCode: "📋 Copy Code",
      btnCopyLink: "🔗 Invite Link",
      lblBoardMode: "Board",
      lblFillBots: "Fill empty seats with Bots",
      btnStartOnline: "▶ Start Match",
      btnLeaveRoom: "Leave",
      trayTitle: "Cowries",
      trayTitleTip: "Tap to roll",
      btnThrow: "🐚 Throw",
      btnRelease: "✨ Enter Coins",
      playersTitle: "Players",
      logTitle: "Log",
      lbTitle: "🏆 Leaderboard",
      btnClose: "✕ Close",
      btnResetLb: "🗑 Reset",
      rulesTitle: "📜 Rules",
      rulesHead1: "Basics",
      rulesList1:
        "<li><strong>5×5:</strong> 4 coins. 1→1, 4→2, 8→4 entry.</li>" +
        "<li><strong>7×7:</strong> 8 coins. 1→1, 4→4, 8→8 entry.</li>" +
        "<li><strong>Extra turn:</strong> 1, 4, 8, or capture.</li>" +
        "<li><strong>3× Streak:</strong> same special roll 3× skips turn.</li>" +
        "<li><strong>Safe:</strong> X cells &amp; Center.</li>" +
        "<li><strong>Auto-Rejoin:</strong> reconnects cleanly online.</li>",
      winFallback: "Winner!",
      btnPlayAgain: "↻ Play Again",
      btnFullscreen: "⛶ Full",
      btnExitFullscreen: "✕ Exit",
      btnAudioSettings: "🎚 Audio",
      btnOpenAudio: "🎚 Sound Mixer",
      settingsTitle: "🎚 Sound Settings",
      masterSoundTitle: "Master Sound",
      masterSoundHint: "Mute or scale all effects",
      sfxListTitle: "Individual Sound Effects",
      btnResetAudio: "↻ Reset Audio",
    },
    te: {
      brandTitle: "అష్ట చెమ్మా",
      brandSub: "5×5 & 7×7 • లోకల్ & ఆన్‌లైన్",
      navHome: "🏠 హోమ్",
      navSetup: "⚙ సెటప్",
      navOnline: "🌐 ఆన్‌లైన్",
      navBoard: "🎲 బోర్డు",
      navLeaderboard: "🏆 ర్యాంక్స్",
      navRules: "📜 నియమాలు",
      navRestart: "↻ రీస్టార్ట్",
      btnBotTakeover: "🤖 బాట్ టర్న్",
      btnReconnect: "🔄 రీకనెక్ట్",
      savedMatchTitle: "💾 సేవ్ చేసిన ఆట",
      btnResume: "▶ కొనసాగించు",
      btnDiscard: "✕ తొలగించు",
      pillCowries: "4 గవ్వలు",
      pillOnline: "ఆన్‌లైన్",
      pillThemes: "మట్టి / డార్క్",
      homeTitle: "అష్ట చెమ్మా ఆడండి",
      homeSub: "క్లాసిక్ బోర్డు • 4 గవ్వల Physics • ఆటో-సేవ్",
      tile2PTitle: "⚔️ 2 ఆటగాళ్లు",
      tile2PDesc: "ఎదురెదురు బాక్సులు",
      tileSoloTitle: "🤖 1P vs 3 బాట్స్",
      tileSoloDesc: "త్వరిత AI మ్యాచ్",
      tileSetupTitle: "⚙ సెటప్",
      tileSetupDesc: "5×5 / 7×7, పేర్లు & కాయిన్స్",
      tileOnlineTitle: "🌐 ఆన్‌లైన్ రూమ్",
      tileOnlineDesc: "6-అక్షరాల కోడ్ & ఆటో-రీజాయిన్",
      entryRulesTitle: "ఎంట్రీ నియమాలు",
      thCowries: "గవ్వలు",
      rollRow1: "కన్ను (1)",
      rollRow23: "2 / 3",
      rollRow4: "చెమ్మ (4)",
      rollRow8: "అష్ట (8)",
      val1: "1 కాయిన్",
      val2: "2 కాయిన్స్",
      val4: "4 కాయిన్స్",
      val8: "8 (అన్నీ)",
      valNone: "—",
      homeTips: "• 1/4/8 వరుసగా 3× పడితే టర్న్ మిస్.<br/>• సేఫ్: X గడులు &amp; భండారం.",
      setupStep1: "1. మోడ్",
      btnBackHome: "← హోమ్",
      mode5Title: "5×5 క్లాసిక్",
      mode5Desc: "4 కాయిన్స్ • 1→1, 4→2, 8→4",
      mode7Title: "7×7 పెద్ద బోర్డు",
      mode7Desc: "8 కాయిన్స్ • 1→1, 4→4, 8→8",
      setupStep2: "2. ఆటగాళ్లు",
      setupPlayersHint: "ఇద్దరైతే ఎదురెదురు బాక్సులు.",
      oppNoteText: "⚔️ 2P: ఎదురెదురు బాక్సులు",
      btnStartLocal: "▶ ప్రారంభించు",
      btnQuick2P: "⚔️ 2P",
      btnQuickSolo: "🤖 1P vs 3 బాట్స్",
      setupStep3: "3. నియమాలు",
      lblSurface: "ట్రే ఉపరితలం",
      lblSurfaceHint: "బౌన్స్ & ఘర్షణ",
      surfMud: "మట్టి (మధ్యస్థం)",
      surfWood: "చెక్క (చురుకు)",
      surfBrass: "ఇత్తడి (ఎక్కువ)",
      lblAutoRejoin: "ఆటో-రీజాయిన్",
      lblAutoRejoinHint: "డిస్కనెక్ట్ తర్వాత తిరిగి కలుస్తుంది",
      lblCaptureGate: "కటింగ్ గేట్",
      lblCaptureGateHint: "లోపలికి ముందు 1 కట్",
      lblExactFinish: "ఖచ్చిత ఫినిష్",
      lblExactFinishHint: "భండారానికి ఖచ్చిత నెంబర్",
      onlineTitle: "🌐 ఆన్‌లైన్ రూమ్",
      onlineSub: "నెట్ కట్ అయినా ఆటో-రీజాయిన్ అవుతుంది.",
      phYourName: "మీ పేరు",
      phRoomCode: "కోడ్ (K7M9P2)",
      btnCreateRoom: "＋ రూమ్ క్రియేట్",
      btnJoinRoom: "జాయిన్",
      lblTurnSettings: "⚙ కస్టమ్ TURN",
      lobbyTitle: "లాబీ",
      lobbyEmpty: "రూమ్ క్రియేట్ చేయండి లేదా కోడ్ వేయండి.",
      btnCopyCode: "📋 కోడ్ కాపీ",
      btnCopyLink: "🔗 ఇన్వైట్ లింక్",
      lblBoardMode: "బోర్డు",
      lblFillBots: "ఖాళీ సీట్లకు బాట్స్",
      btnStartOnline: "▶ మ్యాచ్ స్టార్ట్",
      btnLeaveRoom: "లీవ్",
      trayTitle: "గవ్వలు",
      trayTitleTip: "వేయడానికి ట్యాప్ చేయండి",
      btnThrow: "🐚 వేయండి",
      btnRelease: "✨ కాయిన్స్ దింపు",
      playersTitle: "ఆటగాళ్లు",
      logTitle: "లాగ్",
      lbTitle: "🏆 లీడర్‌బోర్డ్",
      btnClose: "✕ మూయి",
      btnResetLb: "🗑 రీసెట్",
      rulesTitle: "📜 నియమాలు",
      rulesHead1: "ప్రాథమికాలు",
      rulesList1:
        "<li><strong>5×5:</strong> 4 కాయిన్స్. 1→1, 4→2, 8→4 ఎంట్రీ.</li>" +
        "<li><strong>7×7:</strong> 8 కాయిన్స్. 1→1, 4→4, 8→8 ఎంట్రీ.</li>" +
        "<li><strong>ఎక్స్‌ట్రా టర్న్:</strong> 1, 4, 8 లేదా కటింగ్.</li>" +
        "<li><strong>3× స్ట్రీక్:</strong> ఒకే స్పెషల్ 3× పడితే టర్న్ మిస్.</li>" +
        "<li><strong>సేఫ్:</strong> X గడులు &amp; భండారం.</li>" +
        "<li><strong>ఆటో-రీజాయిన్:</strong> నెట్ రాగానే మళ్ళీ కనెక్ట్.</li>",
      winFallback: "విజేత!",
      btnPlayAgain: "↻ మళ్ళీ ఆడు",
      btnFullscreen: "⛶ ఫుల్",
      btnExitFullscreen: "✕ చిన్నది",
      btnAudioSettings: "🎚 ఆడియో",
      btnOpenAudio: "🎚 సౌండ్ మిక్సర్",
      settingsTitle: "🎚 సౌండ్ సెట్టింగ్స్",
      masterSoundTitle: "మాస్టర్ సౌండ్",
      masterSoundHint: "అన్ని సౌండ్లను నియంత్రించండి",
      sfxListTitle: "విడి సౌండ్ ఎఫెక్ట్స్",
      btnResetAudio: "↻ రీసెట్",
    },
  } as const;

  let curLang: Lang = "en";
  try {
    const savedLang = localStorage.getItem(LANG_KEY);
    if (savedLang === "te" || savedLang === "en") curLang = savedLang;
  } catch {}

  const t = (en: string, te: string): string => (curLang === "te" ? te : en);
  const tr = (key: keyof typeof I18N.en): string => I18N[curLang][key];

  function applyTheme(themeName: string): void {
    const theme: ThemeName = themeName === "dark" ? "dark" : "mud";
    document.documentElement.setAttribute("data-theme", theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute("content", theme === "dark" ? "#0b0f16" : "#382012");
    const btn = document.getElementById("btnTheme");
    if (btn) {
      btn.textContent = theme === "dark" ? t("☀️ Mud", "☀️ మట్టి") : t("🌙 Dark", "🌙 డార్క్");
      btn.setAttribute("aria-pressed", String(theme === "dark"));
    }
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {}
  }

  function initTheme(): void {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(THEME_KEY);
    } catch {}
    if (saved === "dark" || saved === "mud") {
      applyTheme(saved);
    } else {
      const prefersDark = Boolean(
        window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
      );
      applyTheme(prefersDark ? "dark" : "mud");
    }
  }

  /* =========================================================
     1. REALISTIC TRADITIONAL TOKENS
     ========================================================= */
  const TOKENS: Record<TokenId, { id: TokenId; te: string; en: string; svg: () => string }> = {
    chinta: {
      id: "chinta",
      te: "చింత పిక్కలు",
      en: "Tamarind Seed",
      svg: () => `
        <svg viewBox="0 0 44 44" aria-hidden="true">
          <path d="M13 8 C26 4, 37 13, 34 27 C31 37, 15 39, 9 29 C5 20, 7 11, 13 8 Z"
            fill="url(#gradChinta)" stroke="url(#gradChintaRim)" stroke-width="1.5"/>
          <path d="M16 14 C23 12, 28 18, 26 26 C24 31, 16 31, 14 25 C12 20, 13 15, 16 14 Z"
            fill="rgba(26, 9, 2, 0.42)" stroke="rgba(196, 128, 86, 0.25)" stroke-width="0.9"/>
          <ellipse cx="16.5" cy="14.5" rx="3.8" ry="6.2" transform="rotate(-24 16.5 14.5)" fill="rgba(255, 232, 206, 0.42)"/>
          <circle cx="15" cy="11.5" r="1.4" fill="rgba(255,255,255,0.65)"/>
        </svg>`,
    },
    katte: {
      id: "katte",
      te: "కట్టె పుల్లలు",
      en: "Wooden Twigs",
      svg: () => `
        <svg viewBox="0 0 44 44" aria-hidden="true">
          <g transform="rotate(30 22 22)">
            <path d="M6 19 C14 18, 29 19.5, 38 18.5 L38.5 24.5 C28 25.5, 15 24, 6.5 25 Z"
              fill="url(#gradWoodBot)" stroke="#3b1e08" stroke-width="1.2"/>
            <ellipse cx="38.2" cy="21.5" rx="1.6" ry="3" fill="#e0c092" stroke="#5e3614" stroke-width="0.8"/>
            <path d="M12 21 L24 21.5 M27 22.5 L34 22" stroke="#3b1e08" stroke-width="0.9" opacity="0.65"/>
          </g>
          <ellipse cx="22" cy="22" rx="6" ry="4" fill="rgba(0,0,0,0.45)"/>
          <g transform="rotate(-28 22 22)">
            <path d="M6 18.5 C16 19.5, 28 17.8, 38 19 L37.8 25 C28 24, 15 25.5, 6 24.5 Z"
              fill="url(#gradWoodTop)" stroke="#47260b" stroke-width="1.2"/>
            <ellipse cx="6.2" cy="21.5" rx="1.6" ry="3" fill="#ead0a6" stroke="#633a16" stroke-width="0.8"/>
            <circle cx="24" cy="21" r="1.4" fill="#542e10"/>
            <path d="M11 20.5 L20 20 M27 22.5 L35 22" stroke="#4f2b0d" stroke-width="0.9" opacity="0.7"/>
          </g>
        </svg>`,
    },
    rallu: {
      id: "rallu",
      te: "చిన్న రాళ్లు",
      en: "River Pebbles",
      svg: () => `
        <svg viewBox="0 0 44 44" aria-hidden="true">
          <path d="M9 23 C7 13, 16 7, 27 9 C35 11, 38 23, 31 32 C23 38, 11 33, 9 23 Z"
            fill="url(#gradPebble)" stroke="#38332d" stroke-width="1.2"/>
          <path d="M13 18 Q22 22 33 17" fill="none" stroke="rgba(255,252,245,0.45)" stroke-width="1.6" stroke-linecap="round"/>
          <circle cx="17" cy="25" r="1.3" fill="#3a352f" opacity="0.65"/>
          <circle cx="27" cy="27" r="1.6" fill="#2e2a25" opacity="0.6"/>
          <circle cx="24" cy="14" r="1" fill="#4f4942" opacity="0.55"/>
          <circle cx="19" cy="14" r="0.9" fill="#ffffff" opacity="0.65"/>
          <ellipse cx="17" cy="14" rx="5" ry="2.6" transform="rotate(-22 17 14)" fill="rgba(255,255,255,0.34)"/>
        </svg>`,
    },
    gaju: {
      id: "gaju",
      te: "గాజు ముక్కలు",
      en: "Glass Shard",
      svg: () => `
        <svg viewBox="0 0 44 44" aria-hidden="true">
          <polygon points="22,5 36,15 31,35 13,36 7,17"
            fill="url(#gradGlassBase)" stroke="#d9fffb" stroke-width="1.5" stroke-linejoin="round"/>
          <polygon points="22,5 28,19 21,35 15,19" fill="url(#gradGlassFacet)"/>
          <polygon points="7,17 15,19 21,35 13,36" fill="rgba(9, 74, 68, 0.35)"/>
          <polygon points="22,5 36,15 28,19" fill="rgba(255,255,255,0.48)"/>
          <line x1="15" y1="19" x2="28" y2="19" stroke="rgba(255,255,255,0.72)" stroke-width="1.1"/>
          <circle cx="19" cy="12" r="1.6" fill="#ffffff" opacity="0.85"/>
        </svg>`,
    },
    coin: {
      id: "coin",
      te: "నాణెం (Brass Coin)",
      en: "Real Brass Coin",
      svg: () => `
        <svg viewBox="0 0 44 44" aria-hidden="true">
          <circle cx="22" cy="22" r="16.5" fill="url(#gradCoin)" stroke="#5c3c05" stroke-width="1.4"/>
          <circle cx="22" cy="22" r="13.5" fill="none" stroke="#fff0a6" stroke-width="1" stroke-dasharray="2 2"/>
          <circle cx="22" cy="22" r="10.5" fill="none" stroke="#7d5309" stroke-width="1.2"/>
          <text x="22" y="26.5" text-anchor="middle" font-size="13" font-weight="900" fill="#5c3c05">₹</text>
          <ellipse cx="16" cy="13" rx="5" ry="2" transform="rotate(-30 16 13)" fill="rgba(255,255,255,0.45)"/>
        </svg>`,
    },
  };

  const TOKEN_KEYS = Object.keys(TOKENS) as TokenId[];

  /* =========================================================
     2. CONSTANTS, ROUTES & STORAGE KEYS
     ========================================================= */
  const LOCAL_SAVE_KEY = "swamiverse_ac_local_save_v2";
  const ONLINE_SAVE_KEY = "swamiverse_ac_online_save_v2";
  const CLIENT_TOKEN_KEY = "swamiverse_ac_client_token_v2";
  const LB_KEY = "swamiverse_ashta_chamma_lb_v1";

  const SEATS: Record<SeatId, { id: SeatId; te: string; en: string; color: string; pocketId: string }> = {
    red: { id: "red", te: "ఎరుపు", en: "Red", color: "#e53935", pocketId: "pocket-red" },
    yellow: { id: "yellow", te: "పసుపు", en: "Yellow", color: "#fdd835", pocketId: "pocket-yellow" },
    blue: { id: "blue", te: "నీలం", en: "Blue", color: "#1e88e5", pocketId: "pocket-blue" },
    green: { id: "green", te: "ఆకుపచ్చ", en: "Green", color: "#43a047", pocketId: "pocket-green" },
  };

  const OPPOSITE_SLOT: Record<SeatId, SeatId> = {
    red: "blue",
    blue: "red",
    yellow: "green",
    green: "yellow",
  };
  const SEAT_ORDER: SeatId[] = ["red", "yellow", "blue", "green"];

  const SURFACES: Record<
    SurfaceKey,
    { restitution: number; wallRestitution: number; friction: number; css: string }
  > = {
    mud: { restitution: 0.44, wallRestitution: 0.65, friction: 0.88, css: "surface-mud" },
    wood: { restitution: 0.62, wallRestitution: 0.76, friction: 0.92, css: "surface-wood" },
    brass: { restitution: 0.76, wallRestitution: 0.86, friction: 0.955, css: "surface-brass" },
  };

  const ROUTE_5_RED: [number, number][] = [
    [0, 2], [0, 1], [0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [4, 1],
    [4, 2], [4, 3], [4, 4], [3, 4], [2, 4], [1, 4], [0, 4], [0, 3],
    [1, 3], [2, 3], [3, 3], [3, 2], [3, 1], [2, 1], [1, 1], [1, 2],
    [2, 2],
  ];

  const ROUTE_7_RED: [number, number][] = [
    [0, 3], [0, 2], [0, 1], [0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0], [6, 0],
    [6, 1], [6, 2], [6, 3], [6, 4], [6, 5], [6, 6], [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6], [0, 5], [0, 4],
    [1, 4], [1, 5], [2, 5], [3, 5], [4, 5], [5, 5], [5, 4], [5, 3], [5, 2], [5, 1], [4, 1], [3, 1], [2, 1], [1, 1], [1, 2], [1, 3],
    [2, 3], [2, 2], [3, 2], [4, 2], [4, 3], [4, 4], [3, 4], [2, 4],
    [3, 3],
  ];

  function buildRoutes(size: BoardSize): Record<SeatId, [number, number][]> {
    const base = size === 5 ? ROUTE_5_RED : ROUTE_7_RED;
    const rot = ([r, c]: [number, number]): [number, number] => [size - 1 - c, r];
    const red = base;
    const yellow = red.map(rot);
    const blue = yellow.map(rot);
    const green = blue.map(rot);
    return { red, yellow, blue, green };
  }

  const ROUTES_BY_SIZE: Record<BoardSize, Record<SeatId, [number, number][]>> = {
    5: buildRoutes(5),
    7: buildRoutes(7),
  };

  const MODES: Record<
    BoardSize,
    {
      size: BoardSize;
      labelEn: string;
      labelTe: string;
      coinsPerPlayer: number;
      outerEndIndex: number;
      finishIndex: number;
      centerKey: string;
      safeX: Set<string>;
      slotStarts: Record<string, SeatId>;
      entryMap: Record<number, number>;
    }
  > = {
    5: {
      size: 5,
      labelEn: "5×5 Classic",
      labelTe: "5×5 క్లాసిక్",
      coinsPerPlayer: 4,
      outerEndIndex: 15,
      finishIndex: 24,
      centerKey: "2,2",
      safeX: new Set(["0,2", "2,0", "4,2", "2,4"]),
      slotStarts: { "0,2": "red", "2,0": "yellow", "4,2": "blue", "2,4": "green" },
      entryMap: { 1: 1, 4: 2, 8: 4 },
    },
    7: {
      size: 7,
      labelEn: "7×7 Grand",
      labelTe: "7×7 పెద్ద బోర్డు",
      coinsPerPlayer: 8,
      outerEndIndex: 23,
      finishIndex: 48,
      centerKey: "3,3",
      safeX: new Set(["0,3", "3,0", "6,3", "3,6", "1,1", "1,5", "5,1", "5,5"]),
      slotStarts: { "0,3": "red", "3,0": "yellow", "6,3": "blue", "3,6": "green" },
      entryMap: { 1: 1, 4: 4, 8: 8 },
    },
  };

  const COWRIE_OUTCOMES: Record<number, ThrowOutcome> = {
    1: { steps: 1, te: "కన్ను", en: "Kannu", special: true, extraTurn: true },
    2: { steps: 2, te: "రెండు", en: "Two", special: false, extraTurn: false },
    3: { steps: 3, te: "మూడు", en: "Three", special: false, extraTurn: false },
    4: { steps: 4, te: "చెమ్మ", en: "Chemma", special: true, extraTurn: true },
    0: { steps: 8, te: "అష్ట", en: "Ashta", special: true, extraTurn: true },
  };

  function safeReadJSON<T>(key: string): T | null {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }

  function safeWriteJSON(key: string, val: unknown): void {
    try {
      if (val === null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(val));
    } catch {}
  }

  function safeReadSessionJSON<T>(key: string): T | null {
    try {
      const raw = sessionStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }

  function safeWriteSessionJSON(key: string, val: unknown): void {
    try {
      if (val === null) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify(val));
    } catch {}
  }

  function el<T extends HTMLElement = HTMLElement>(id: string): T {
    return document.getElementById(id) as T;
  }

  function esc(s: unknown): string {
    return String(s).replace(/[&<>"']/g, (m) => {
      const map: Record<string, string> = {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      };
      return map[m] || m;
    });
  }

  function copyTextSafe(text: string): Promise<boolean> {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      return navigator.clipboard
        .writeText(text)
        .then(() => true)
        .catch(() => fallbackCopyText(text));
    }
    return Promise.resolve(fallbackCopyText(text));
  }

  function fallbackCopyText(text: string): boolean {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      ta.setAttribute("readonly", "");
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }

  function validSurface(key: unknown): SurfaceKey {
    return key === "wood" || key === "brass" || key === "mud" ? key : "mud";
  }

  function validToken(key: unknown): TokenId {
    return typeof key === "string" && key in TOKENS ? (key as TokenId) : "chinta";
  }

  function isValidGameState(candidate: unknown): candidate is GameState {
    if (!candidate || typeof candidate !== "object") return false;
    const s = candidate as Partial<GameState>;
    return (
      (s.size === 5 || s.size === 7) &&
      Array.isArray(s.activeOrder) &&
      s.activeOrder.length >= 2 &&
      Boolean(s.players) &&
      typeof s.turnIndex === "number" &&
      s.turnIndex >= 0 &&
      s.turnIndex < s.activeOrder.length &&
      Boolean(s.players?.[s.activeOrder[s.turnIndex]]) &&
      Array.isArray(s.logs)
    );
  }

  /* =========================================================
     3. CRYPTO RANDOM & WEB AUDIO SOUND FX
     ========================================================= */
  function secureShells(): number[] {
    if (window.crypto && typeof crypto.getRandomValues === "function") {
      const arr = new Uint8Array(4);
      crypto.getRandomValues(arr);
      return Array.from(arr, (b) => b & 1);
    }
    return [0, 1, 2, 3].map(() => (Math.random() < 0.5 ? 1 : 0));
  }

  type SfxId =
    | "click"
    | "throwStart"
    | "cowrieRoll"
    | "clack"
    | "specialRoll"
    | "stepTouch"
    | "release"
    | "finish"
    | "cut"
    | "miss"
    | "turnSwitch"
    | "netJoin"
    | "netLeave"
    | "win";

  interface SfxDef {
    id: SfxId;
    en: string;
    te: string;
    hintEn: string;
    hintTe: string;
  }

  interface SfxPref {
    volume: number; // 0..1
    muted: boolean;
  }

  interface AudioPrefs {
    masterVolume: number; // 0..1
    masterMuted: boolean;
    effects: Record<SfxId, SfxPref>;
  }

  const SFX_DEFS: readonly SfxDef[] = [
    { id: "click",       en: "Click",        te: "క్లిక్",         hintEn: "Coin select & taps",     hintTe: "కాయిన్ ఎంచుకున్నప్పుడు" },
    { id: "throwStart",  en: "Cowrie Throw", te: "గవ్వల విసురు",   hintEn: "Launch whoosh",          hintTe: "గవ్వలు వేసే శబ్దం" },
    { id: "cowrieRoll",  en: "Cowrie Roll",  te: "గవ్వల రోల్",     hintEn: "Tray rolling friction",  hintTe: "ట్రేలో దొర్లుతున్న శబ్దం" },
    { id: "clack",       en: "Cowrie Clack", te: "గవ్వల టక్కర్",   hintEn: "Tray bounce hits",       hintTe: "ట్రేలో తగిలే శబ్దం" },
    { id: "specialRoll", en: "Special Roll", te: "స్పెషల్ రోల్",    hintEn: "1, 4, or 8 chime",       hintTe: "1, 4 లేదా 8 వచ్చినప్పుడు" },
    { id: "stepTouch",   en: "Coin Step",    te: "కాయిన్ అడుగు",   hintEn: "Board hop note",         hintTe: "కాయిన్ కదిలే శబ్దం" },
    { id: "release",     en: "Coin Entry",   te: "కాయిన్ ఎంట్రీ",   hintEn: "Entering the board",     hintTe: "బోర్డులోకి దింపినప్పుడు" },
    { id: "finish",      en: "Center Finish",te: "భండారం",        hintEn: "Coin reaches center",    hintTe: "భండారానికి చేరినప్పుడు" },
    { id: "cut",         en: "Capture / Cut",te: "కటింగ్",         hintEn: "Sending opponent home",  hintTe: "కాయిన్ కట్ చేసినప్పుడు" },
    { id: "miss",        en: "Turn Skip",    te: "టర్న్ మిస్",      hintEn: "3× streak penalty",      hintTe: "3× స్ట్రీక్ మిస్" },
    { id: "turnSwitch",  en: "Turn Switch",  te: "టర్న్ మార్పు",    hintEn: "Next player cue",        hintTe: "తదుపరి ప్లేయర్ సూచన" },
    { id: "netJoin",     en: "Online Join",  te: "రూమ్ జాయిన్",    hintEn: "Player enters room",     hintTe: "ప్లేయర్ చేరినప్పుడు" },
    { id: "netLeave",    en: "Online Leave", te: "రూమ్ లీవ్",      hintEn: "Player leaves room",     hintTe: "ప్లేయర్ వెళ్ళినప్పుడు" },
    { id: "win",         en: "Victory",      te: "విజయం",          hintEn: "Match win fanfare",      hintTe: "మ్యాచ్ గెలిచినప్పుడు" },
  ];

  const AUDIO_PREFS_KEY = "swamiverse_ac_audio_v1";

  function defaultAudioPrefs(): AudioPrefs {
    const effects = {} as Record<SfxId, SfxPref>;
    SFX_DEFS.forEach((d) => {
      effects[d.id] = { volume: 1, muted: false };
    });
    return { masterVolume: 1, masterMuted: false, effects };
  }

  function clamp01(n: unknown, fallback = 1): number {
    const v = typeof n === "number" ? n : Number(n);
    if (!Number.isFinite(v)) return fallback;
    return Math.max(0, Math.min(1, v));
  }

  function loadAudioPrefs(): AudioPrefs {
    const base = defaultAudioPrefs();
    try {
      const raw = localStorage.getItem(AUDIO_PREFS_KEY);
      if (!raw) return base;
      const parsed = JSON.parse(raw) as Partial<AudioPrefs>;
      if (parsed && typeof parsed === "object") {
        base.masterVolume = clamp01(parsed.masterVolume, 1);
        base.masterMuted = Boolean(parsed.masterMuted);
        if (parsed.effects && typeof parsed.effects === "object") {
          SFX_DEFS.forEach((d) => {
            const p = (parsed.effects as Record<string, Partial<SfxPref>>)[d.id];
            if (p && typeof p === "object") {
              base.effects[d.id] = {
                volume: clamp01(p.volume, 1),
                muted: Boolean(p.muted),
              };
            }
          });
        }
      }
    } catch {}
    return base;
  }

  function saveAudioPrefs(prefs: AudioPrefs): void {
    try {
      localStorage.setItem(AUDIO_PREFS_KEY, JSON.stringify(prefs));
    } catch {}
  }

  const Sound = (() => {
    let ctx: AudioContext | null = null;
    let prefs: AudioPrefs = loadAudioPrefs();
    let activeGainScale = 1;
    let lastClackAt = 0;

    function effectiveScale(id: SfxId): number {
      if (prefs.masterMuted) return 0;
      const eff = prefs.effects[id];
      if (!eff || eff.muted) return 0;
      return Math.max(0, Math.min(1, prefs.masterVolume * eff.volume));
    }

    function withEffect(id: SfxId, fn: () => void, bypassMute = false): void {
      const scale = bypassMute
        ? Math.max(0, Math.min(1, prefs.masterVolume * (prefs.effects[id]?.volume ?? 1)))
        : effectiveScale(id);
      if (scale <= 0.0001) return;
      const prev = activeGainScale;
      activeGainScale = scale;
      try {
        fn();
      } finally {
        activeGainScale = prev;
      }
    }

    function getCtx(): AudioContext | null {
      if (prefs.masterMuted && activeGainScale <= 0.0001) return null;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!ctx && AudioCtx) {
        try {
          ctx = new AudioCtx();
        } catch {
          return null;
        }
      }
      if (!ctx) return null;
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      return ctx;
    }

    function unlock(): void {
      if (prefs.masterMuted) return;
      getCtx();
    }

    function play(
      freq: number,
      dur: number,
      type: OscillatorType = "sine",
      vol = 0.08,
      delay = 0,
      endFreq?: number
    ): void {
      const finalVol = vol * activeGainScale;
      if (finalVol <= 0.0001) return;
      const c = getCtx();
      if (!c) return;
      try {
        const t = c.currentTime + delay;
        const osc = c.createOscillator();
        const gain = c.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, t);
        if (endFreq !== undefined) {
          osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), t + dur);
        }
        gain.gain.setValueAtTime(finalVol, t);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        osc.connect(gain);
        gain.connect(c.destination);
        osc.start(t);
        osc.stop(t + dur);
      } catch {}
    }

    function noiseBurst(dur: number, centerFreq: number, q: number, vol: number, delay = 0): void {
      const finalVol = vol * activeGainScale;
      if (finalVol <= 0.0001) return;
      const c = getCtx();
      if (!c) return;
      try {
        const t = c.currentTime + delay;
        const sampleCount = Math.max(1, Math.floor(c.sampleRate * dur));
        const buf = c.createBuffer(1, sampleCount, c.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < sampleCount; i++) {
          data[i] = (Math.random() * 2 - 1) * (1 - i / sampleCount);
        }
        const src = c.createBufferSource();
        src.buffer = buf;
        const filter = c.createBiquadFilter();
        filter.type = "bandpass";
        filter.frequency.setValueAtTime(centerFreq, t);
        filter.Q.setValueAtTime(q, t);
        const gain = c.createGain();
        gain.gain.setValueAtTime(finalVol, t);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        src.connect(filter);
        filter.connect(gain);
        gain.connect(c.destination);
        src.start(t);
      } catch {}
    }

    // Continuous surface-tuned granular rolling loop nodes
    let rollSrc: AudioBufferSourceNode | null = null;
    let rollFilter: BiquadFilterNode | null = null;
    let rollGain: GainNode | null = null;
    let rollBuf: AudioBuffer | null = null;
    let rollStopTimer: number | undefined;
    let lastFlutterAt = 0;

    function surfaceRollParams(surface: SurfaceKey): { baseFreq: number; spanFreq: number; q: number; maxGain: number } {
      if (surface === "brass") return { baseFreq: 1850, spanFreq: 1350, q: 3.1, maxGain: 0.085 };
      if (surface === "wood") return { baseFreq: 920, spanFreq: 720, q: 2.2, maxGain: 0.1 };
      return { baseFreq: 560, spanFreq: 460, q: 1.5, maxGain: 0.115 };
    }

    function ensureRollNoiseBuffer(c: AudioContext): AudioBuffer {
      if (rollBuf && rollBuf.sampleRate === c.sampleRate) return rollBuf;
      const len = Math.floor(c.sampleRate * 1.4);
      const buf = c.createBuffer(1, len, c.sampleRate);
      const data = buf.getChannelData(0);
      // Textured granular pink-ish noise so rolling sounds like shell ridges over a tray
      let b0 = 0;
      let b1 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.94 * b0 + w * 0.06;
        b1 = 0.65 * b1 + w * 0.35;
        const grain = Math.sin(i * 0.011) * 0.35 + Math.sin(i * 0.037) * 0.25 + 0.7;
        data[i] = Math.max(-1, Math.min(1, (b0 * 2.2 + b1 * 0.65) * grain));
      }
      rollBuf = buf;
      return buf;
    }

    function stopRoll(): void {
      clearTimeout(rollStopTimer);
      rollStopTimer = undefined;
      if (rollGain && ctx) {
        try {
          const now = ctx.currentTime;
          rollGain.gain.cancelScheduledValues(now);
          rollGain.gain.setTargetAtTime(0.0001, now, 0.035);
        } catch {}
      }
      const oldSrc = rollSrc;
      rollSrc = null;
      rollFilter = null;
      rollGain = null;
      if (oldSrc) {
        window.setTimeout(() => {
          try {
            oldSrc.stop();
            oldSrc.disconnect();
          } catch {}
        }, 160);
      }
    }

    function startRoll(surface: SurfaceKey): void {
      stopRoll();
      const scale = effectiveScale("cowrieRoll");
      if (scale <= 0.0001) return;
      const c = getCtx();
      if (!c) return;
      try {
        const src = c.createBufferSource();
        src.buffer = ensureRollNoiseBuffer(c);
        src.loop = true;
        const filter = c.createBiquadFilter();
        filter.type = "bandpass";
        const p = surfaceRollParams(surface);
        filter.frequency.setValueAtTime(p.baseFreq, c.currentTime);
        filter.Q.setValueAtTime(p.q, c.currentTime);
        const gain = c.createGain();
        gain.gain.setValueAtTime(0.0001, c.currentTime);
        src.connect(filter);
        filter.connect(gain);
        gain.connect(c.destination);
        src.start();
        rollSrc = src;
        rollFilter = filter;
        rollGain = gain;
      } catch {}
    }

    function updateRoll(intensity: number, surface: SurfaceKey): void {
      if (!rollGain || !rollFilter || !ctx) return;
      const scale = effectiveScale("cowrieRoll");
      const clamped = Math.max(0, Math.min(1, intensity));
      const p = surfaceRollParams(surface);
      const now = ctx.currentTime;
      const targetGain = scale <= 0.0001 || clamped < 0.02 ? 0.0001 : p.maxGain * clamped * scale;
      const targetFreq = p.baseFreq + p.spanFreq * clamped + Math.sin(now * 26) * 65 * clamped;
      try {
        rollGain.gain.setTargetAtTime(targetGain, now, 0.028);
        rollFilter.frequency.setTargetAtTime(targetFreq, now, 0.032);
      } catch {}

      // Occasional crisp shell-ridge micro-tick while actively rolling
      const perfNow = performance.now();
      if (clamped > 0.25 && perfNow - lastFlutterAt > 68 + (1 - clamped) * 75) {
        lastFlutterAt = perfNow;
        const surfBoost = surface === "brass" ? 420 : surface === "wood" ? 160 : -40;
        withEffect("cowrieRoll", () => {
          noiseBurst(0.018, p.baseFreq * 1.45 + surfBoost + Math.random() * 280, 4.8, 0.028 * clamped);
        });
      }
    }

    function playRollPreview(): void {
      const c = getCtx();
      if (!c) return;
      try {
        const surf: SurfaceKey = state ? validSurface(state.surface) : "mud";
        const p = surfaceRollParams(surf);
        const now = c.currentTime;
        const dur = 0.68;
        const src = c.createBufferSource();
        src.buffer = ensureRollNoiseBuffer(c);
        const filter = c.createBiquadFilter();
        filter.type = "bandpass";
        filter.frequency.setValueAtTime(p.baseFreq + p.spanFreq * 0.75, now);
        filter.frequency.exponentialRampToValueAtTime(p.baseFreq * 0.85, now + dur);
        filter.Q.setValueAtTime(p.q, now);
        const gain = c.createGain();
        const peak = Math.max(0.0002, p.maxGain * activeGainScale);
        gain.gain.setValueAtTime(0.0002, now);
        gain.gain.linearRampToValueAtTime(peak, now + 0.08);
        gain.gain.exponentialRampToValueAtTime(0.0002, now + dur);
        src.connect(filter);
        filter.connect(gain);
        gain.connect(c.destination);
        src.start(now);
        src.stop(now + dur + 0.02);
        // Add two gentle shell ticks during preview
        noiseBurst(0.022, p.baseFreq * 1.5, 4.2, 0.045, 0.14);
        noiseBurst(0.018, p.baseFreq * 1.35, 4.6, 0.032, 0.34);
      } catch {}
    }

    function triggerRaw(id: SfxId, arg1 = 0, arg2 = 0): void {
      switch (id) {
        case "click":
          play(620, 0.04, "triangle", 0.045, 0, 480);
          break;
        case "throwStart":
          noiseBurst(0.11, 1400, 1.8, 0.06, 0);
          play(260, 0.09, "triangle", 0.045, 0, 520);
          noiseBurst(0.06, 2200, 3.2, 0.04, 0.05);
          break;
        case "cowrieRoll":
          playRollPreview();
          break;
        case "clack": {
          const vol = Math.max(0.015, Math.min(0.1, arg1 * 0.085));
          play(480 + arg2 + Math.random() * 210, 0.036, "triangle", vol, 0, 260);
          noiseBurst(0.025, 1900 + arg2 + Math.random() * 600, 4.5, vol * 0.7);
          break;
        }
        case "specialRoll": {
          const steps = arg1 || 8;
          if (steps === 8) {
            [523, 659, 784, 1046].forEach((f, i) => play(f, 0.16, "triangle", 0.08, i * 0.055));
          } else if (steps === 4) {
            play(523, 0.11, "triangle", 0.075, 0);
            play(659, 0.13, "triangle", 0.075, 0.065);
            play(784, 0.16, "sine", 0.065, 0.13);
          } else {
            play(587, 0.1, "sine", 0.07, 0);
            play(880, 0.14, "triangle", 0.06, 0.06);
          }
          break;
        }
        case "stepTouch": {
          const scale = [330, 370, 415, 440, 494, 554, 587, 659];
          const freq = scale[Math.abs(Math.floor(arg1)) % scale.length];
          play(freq, 0.06, "sine", 0.085, 0, freq * 0.92);
          noiseBurst(0.02, 1200, 3.0, 0.028);
          break;
        }
        case "release":
          play(440, 0.08, "sine", 0.075, 0);
          play(554, 0.09, "triangle", 0.075, 0.055);
          play(659, 0.12, "sine", 0.065, 0.11);
          break;
        case "finish":
          [659, 784, 988, 1319].forEach((f, i) => play(f, 0.2, "triangle", 0.09, i * 0.065));
          break;
        case "cut":
          noiseBurst(0.09, 900, 1.4, 0.09, 0);
          play(520, 0.08, "sawtooth", 0.08, 0, 260);
          play(210, 0.22, "sawtooth", 0.095, 0.07, 110);
          break;
        case "miss":
          play(290, 0.13, "square", 0.055, 0, 220);
          play(200, 0.24, "square", 0.06, 0.11, 130);
          break;
        case "turnSwitch":
          play(392, 0.055, "sine", 0.035, 0, 440);
          break;
        case "netJoin":
          play(523, 0.09, "sine", 0.055, 0);
          play(698, 0.12, "triangle", 0.055, 0.07);
          break;
        case "netLeave":
          play(440, 0.09, "sine", 0.05, 0);
          play(330, 0.12, "sine", 0.045, 0.07);
          break;
        case "win": {
          const melody = [
            { f: 523.25, d: 0.14, t: 0 },
            { f: 659.25, d: 0.14, t: 0.1 },
            { f: 783.99, d: 0.16, t: 0.2 },
            { f: 1046.5, d: 0.36, t: 0.32 },
            { f: 783.99, d: 0.14, t: 0.56 },
            { f: 1046.5, d: 0.48, t: 0.7 },
          ];
          melody.forEach((n) => {
            play(n.f, n.d, "triangle", 0.11, n.t);
            play(n.f * 1.5, n.d * 0.7, "sine", 0.035, n.t + 0.02);
          });
          [1568, 1760, 2093, 2349].forEach((f, i) => play(f, 0.22, "sine", 0.03, 0.35 + i * 0.09));
          break;
        }
      }
    }

    return {
      unlock,
      isEnabled(): boolean {
        return !prefs.masterMuted;
      },
      getPrefs(): AudioPrefs {
        return prefs;
      },
      setMasterVolume(vol: number): void {
        prefs.masterVolume = clamp01(vol, 1);
        saveAudioPrefs(prefs);
      },
      setMasterMuted(muted: boolean): void {
        prefs.masterMuted = Boolean(muted);
        saveAudioPrefs(prefs);
        if (!prefs.masterMuted) withEffect("click", () => play(587, 0.08, "triangle", 0.07));
      },
      setEffectVolume(id: SfxId, vol: number): void {
        prefs.effects[id].volume = clamp01(vol, 1);
        saveAudioPrefs(prefs);
      },
      setEffectMuted(id: SfxId, muted: boolean): void {
        prefs.effects[id].muted = Boolean(muted);
        saveAudioPrefs(prefs);
      },
      resetPrefs(): void {
        prefs = defaultAudioPrefs();
        saveAudioPrefs(prefs);
        withEffect("click", () => play(587, 0.08, "triangle", 0.07));
      },
      preview(id: SfxId): void {
        withEffect(id, () => triggerRaw(id, id === "clack" ? 0.7 : id === "specialRoll" ? 8 : 3, 0));
      },
      toggle(): boolean {
        prefs.masterMuted = !prefs.masterMuted;
        saveAudioPrefs(prefs);
        if (!prefs.masterMuted) withEffect("click", () => play(587, 0.08, "triangle", 0.07));
        return !prefs.masterMuted;
      },
      click(): void {
        withEffect("click", () => triggerRaw("click"));
      },
      throwStart(): void {
        withEffect("throwStart", () => triggerRaw("throwStart"));
      },
      startRoll,
      updateRoll,
      stopRoll,
      clack(intensity = 0.6, pitchBoost = 0): void {
        const now = performance.now();
        if (now - lastClackAt < 38) return;
        lastClackAt = now;
        withEffect("clack", () => triggerRaw("clack", intensity, pitchBoost));
      },
      specialRoll(steps: number): void {
        withEffect("specialRoll", () => triggerRaw("specialRoll", steps));
      },
      stepTouch(pitch = 0): void {
        withEffect("stepTouch", () => triggerRaw("stepTouch", pitch));
      },
      release(): void {
        withEffect("release", () => triggerRaw("release"));
      },
      finish(): void {
        withEffect("finish", () => triggerRaw("finish"));
      },
      cut(): void {
        withEffect("cut", () => triggerRaw("cut"));
      },
      miss(): void {
        withEffect("miss", () => triggerRaw("miss"));
      },
      turnSwitch(): void {
        withEffect("turnSwitch", () => triggerRaw("turnSwitch"));
      },
      netJoin(): void {
        withEffect("netJoin", () => triggerRaw("netJoin"));
      },
      netLeave(): void {
        withEffect("netLeave", () => triggerRaw("netLeave"));
      },
      win(): void {
        withEffect("win", () => triggerRaw("win"));
      },
    };
  })();

  /* =========================================================
     3B. CELEBRATORY CANVAS CONFETTI PARTICLE ENGINE
     ========================================================= */
  const Confetti = (() => {
    type ParticleShape = "rect" | "ribbon" | "circle" | "diamond";
    interface Particle {
      x: number;
      y: number;
      vx: number;
      vy: number;
      size: number;
      color: string;
      shape: ParticleShape;
      rot: number;
      vRot: number;
      tilt: number;
      vTilt: number;
      drag: number;
      gravity: number;
      alpha: number;
      fadeRate: number;
      wobble: number;
    }

    const PALETTE = [
      "#f5c25b",
      "#ffe29a",
      "#e53935",
      "#43a047",
      "#1e88e5",
      "#fdd835",
      "#fbf7ec",
      "#ff8a80",
      "#ffb74d",
    ];
    let particles: Particle[] = [];
    let rafId = 0;
    let lastTime = 0;
    let waveTimers: number[] = [];

    function getCanvas(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
      const canvas = document.getElementById("confettiCanvas") as HTMLCanvasElement | null;
      if (!canvas) return null;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      return { canvas, ctx };
    }

    function resize(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D): { w: number; h: number } {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return { w, h };
    }

    function spawnBurst(originX: number, originY: number, angleDeg: number, spreadDeg: number, count: number, speedMin: number, speedMax: number): void {
      const shapes: ParticleShape[] = ["rect", "ribbon", "circle", "diamond"];
      for (let i = 0; i < count; i++) {
        const rad = ((angleDeg + (Math.random() - 0.5) * spreadDeg) * Math.PI) / 180;
        const speed = speedMin + Math.random() * (speedMax - speedMin);
        particles.push({
          x: originX,
          y: originY,
          vx: Math.cos(rad) * speed,
          vy: Math.sin(rad) * speed,
          size: 6 + Math.random() * 6,
          color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
          shape: shapes[Math.floor(Math.random() * shapes.length)],
          rot: Math.random() * Math.PI * 2,
          vRot: (Math.random() - 0.5) * 10,
          tilt: Math.random() * Math.PI * 2,
          vTilt: 4 + Math.random() * 6,
          drag: 0.985 - Math.random() * 0.01,
          gravity: 340 + Math.random() * 140,
          alpha: 1,
          fadeRate: 0.22 + Math.random() * 0.16,
          wobble: Math.random() * Math.PI * 2,
        });
      }
    }

    function loop(now: number): void {
      const pair = getCanvas();
      if (!pair) {
        rafId = 0;
        return;
      }
      const { canvas, ctx } = pair;
      const { w, h } = resize(canvas, ctx);
      const dt = Math.min(0.032, Math.max(0.004, (now - lastTime) / 1000));
      lastTime = now;

      ctx.clearRect(0, 0, w, h);

      const next: Particle[] = [];
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.vy += p.gravity * dt;
        const damp = Math.pow(p.drag, dt * 60);
        p.vx *= damp;
        p.vy *= damp;
        p.wobble += 4.2 * dt;
        p.x += (p.vx + Math.sin(p.wobble) * 28) * dt;
        p.y += p.vy * dt;
        p.rot += p.vRot * dt;
        p.tilt += p.vTilt * dt;

        if (p.y > h * 0.55 || p.vy > 180) {
          p.alpha -= p.fadeRate * dt;
        }

        if (p.alpha <= 0.02 || p.y > h + 40) continue;
        next.push(p);

        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, p.alpha));
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;

        const tiltScale = Math.max(0.2, Math.abs(Math.cos(p.tilt)));
        if (p.shape === "rect") {
          ctx.fillRect(-p.size * 0.5, -p.size * 0.35 * tiltScale, p.size, p.size * 0.7 * tiltScale);
        } else if (p.shape === "ribbon") {
          ctx.fillRect(-p.size * 0.9, -p.size * 0.18, p.size * 1.8, p.size * 0.36);
        } else if (p.shape === "circle") {
          ctx.beginPath();
          ctx.arc(0, 0, p.size * 0.38, 0, Math.PI * 2);
          ctx.fill();
        } else {
          const r = p.size * 0.52;
          ctx.beginPath();
          ctx.moveTo(0, -r);
          ctx.lineTo(r * tiltScale, 0);
          ctx.lineTo(0, r);
          ctx.lineTo(-r * tiltScale, 0);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }

      particles = next;
      if (particles.length > 0) {
        rafId = requestAnimationFrame(loop);
      } else {
        ctx.clearRect(0, 0, w, h);
        rafId = 0;
      }
    }

    function ensureRunning(): void {
      if (rafId) return;
      lastTime = performance.now();
      rafId = requestAnimationFrame(loop);
    }

    return {
      burst(): void {
        waveTimers.forEach((id) => clearTimeout(id));
        waveTimers = [];
        const w = window.innerWidth || 800;
        const h = window.innerHeight || 600;

        // Dual side cannons + center shower
        spawnBurst(w * 0.08, h * 0.86, -62, 46, 55, 420, 820);
        spawnBurst(w * 0.92, h * 0.86, -118, 46, 55, 420, 820);
        spawnBurst(w * 0.5, h * 0.18, 90, 140, 35, 90, 260);
        ensureRunning();

        // Follow-up festive waves
        waveTimers.push(
          window.setTimeout(() => {
            const ww = window.innerWidth || 800;
            const hh = window.innerHeight || 600;
            spawnBurst(ww * 0.25, hh * 0.92, -74, 42, 42, 460, 820);
            spawnBurst(ww * 0.75, hh * 0.92, -106, 42, 42, 460, 820);
            ensureRunning();
          }, 420),
          window.setTimeout(() => {
            const ww = window.innerWidth || 800;
            spawnBurst(ww * 0.5, -10, 90, 150, 48, 120, 300);
            ensureRunning();
          }, 950)
        );
      },
      clear(): void {
        waveTimers.forEach((id) => clearTimeout(id));
        waveTimers = [];
        particles = [];
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
        const pair = getCanvas();
        if (pair) {
          const { w, h } = resize(pair.canvas, pair.ctx);
          pair.ctx.clearRect(0, 0, w, h);
        }
      },
    };
  })();

  /* =========================================================
     4. 2D + Z GRAVITY COWRIE PHYSICS ENGINE
     ========================================================= */
  function cowrieFaceSVG(open: boolean): string {
    return `
      <svg viewBox="0 0 42 56" aria-hidden="true">
        <ellipse cx="21" cy="28" rx="15.5" ry="23.5"
          fill="url(#${open ? "gradCowrieOpen" : "gradCowrieClosed"})"
          stroke="#2a1507" stroke-width="1.6"/>
        ${
          open
            ? `
          <path d="M21 8 C19 19, 23 36, 21 48" stroke="#2d1709" stroke-width="4.4" stroke-linecap="round" fill="none"/>
          <path d="M21 10 C19.5 20, 22.5 35, 21 46" stroke="#140802" stroke-width="2" stroke-linecap="round" fill="none"/>
          <path d="M15 14 L19 15.5 M13.5 20 L18.5 20.5 M13.5 26 L18.5 26 M13.5 32 L18.5 32 M14.5 38 L19 37.5
                   M27 14 L23 15.5 M28.5 20 L23.5 20.5 M28.5 26 L23.5 26 M28.5 32 L23.5 32 M27.5 38 L23 37.5"
            stroke="#85653d" stroke-width="1.5" stroke-linecap="round"/>
          <ellipse cx="14.5" cy="18" rx="2.4" ry="8" fill="rgba(255,255,255,0.55)"/>
        `
            : `
          <ellipse cx="14.5" cy="17" rx="4.2" ry="8.5" transform="rotate(-12 14.5 17)" fill="rgba(255,250,240,0.34)"/>
          <circle cx="25" cy="16" r="2.2" fill="#4f270c" opacity="0.45"/>
          <circle cx="27" cy="28" r="2.7" fill="#4f270c" opacity="0.5"/>
          <circle cx="17" cy="35" r="2.1" fill="#4f270c" opacity="0.42"/>
          <circle cx="24" cy="40" r="1.7" fill="#4f270c" opacity="0.45"/>
          <path d="M21 6 Q24 28 21 50" fill="none" stroke="rgba(255,244,224,0.28)" stroke-width="1.6"/>
        `
        }
      </svg>`;
  }

  let physicsRafId = 0;
  let cowrieNodes: Array<{
    body: HTMLDivElement;
    shadow: HTMLDivElement;
    wrap: HTMLDivElement;
    lastOpen: boolean;
  }> = [];

  /* =========================================================
     4B. COWRIE TRAY PARTICLE DUST TRAIL
     ========================================================= */
  const CowrieDust = (() => {
    interface DustParticle {
      x: number;
      y: number;
      vx: number;
      vy: number;
      radius: number;
      grow: number;
      alpha: number;
      life: number;
      maxLife: number;
      color: string;
      speck: boolean;
    }

    let canvas: HTMLCanvasElement | null = null;
    let ctx: CanvasRenderingContext2D | null = null;
    let particles: DustParticle[] = [];
    let rafId = 0;
    let lastTime = 0;
    let width = 300;
    let height = 112;

    const prefersReduced = (): boolean =>
      Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

    function paletteFor(surface: SurfaceKey): string[] {
      const isDark = document.documentElement.getAttribute("data-theme") === "dark";
      if (surface === "brass") return ["#ffe29a", "#f5c25b", "#fff5d6", "#d89f3c"];
      if (surface === "wood") return ["#f2dec0", "#d4b07a", "#b88a50", "#faedd6"];
      if (isDark) return ["#cbd5e1", "#94a3b8", "#e2e8f0", "#64748b"];
      return ["#ebd5b3", "#c99f6e", "#a97848", "#f7ead4"];
    }

    function ensureCanvas(arena: HTMLElement): void {
      let existing = arena.querySelector<HTMLCanvasElement>(".cowrie-dust-canvas");
      if (!existing) {
        existing = document.createElement("canvas");
        existing.className = "cowrie-dust-canvas";
        existing.setAttribute("aria-hidden", "true");
        arena.prepend(existing);
      }
      canvas = existing;
      ctx = canvas.getContext("2d");
      const w = arena.clientWidth || 300;
      const h = arena.clientHeight || 112;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
      width = w;
      height = h;
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function pushParticle(p: DustParticle): void {
      if (particles.length >= 160) particles.shift();
      particles.push(p);
    }

    function spawnTrail(cx: number, cy: number, vx: number, vy: number, surface: SurfaceKey, speedNorm: number): void {
      if (prefersReduced()) return;
      const pal = paletteFor(surface);
      const count = speedNorm > 0.55 ? 2 : 1;
      for (let i = 0; i < count; i++) {
        const backX = -vx * 0.14 + (Math.random() - 0.5) * 26;
        const backY = -vy * 0.14 + (Math.random() - 0.5) * 22;
        const speck = Math.random() < 0.28;
        const maxLife = speck ? 0.34 + Math.random() * 0.22 : 0.42 + Math.random() * 0.34;
        pushParticle({
          x: cx + (Math.random() - 0.5) * 14,
          y: cy + (Math.random() - 0.5) * 12,
          vx: backX,
          vy: backY - 4 - Math.random() * 8,
          radius: speck ? 1 + Math.random() * 1.1 : 3.2 + Math.random() * 3.8,
          grow: speck ? 0 : 12 + Math.random() * 10,
          alpha: speck ? 0.65 : 0.24 + speedNorm * 0.2,
          life: maxLife,
          maxLife,
          color: pal[Math.floor(Math.random() * pal.length)],
          speck,
        });
      }
    }

    function spawnImpact(cx: number, cy: number, surface: SurfaceKey, intensity: number): void {
      if (prefersReduced()) return;
      const pal = paletteFor(surface);
      const count = Math.min(12, Math.max(4, Math.round(4 + intensity * 7)));
      for (let i = 0; i < count; i++) {
        const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
        const spd = 24 + Math.random() * (54 + intensity * 46);
        const speck = i % 3 === 0;
        const maxLife = speck ? 0.38 + Math.random() * 0.24 : 0.46 + Math.random() * 0.34;
        pushParticle({
          x: cx + Math.cos(ang) * 6,
          y: cy + Math.sin(ang) * 4,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd * 0.72 - 8,
          radius: speck ? 1.1 + Math.random() * 1.1 : 3.8 + Math.random() * 3.8,
          grow: speck ? 0 : 14 + Math.random() * 10,
          alpha: speck ? 0.75 : 0.34 + intensity * 0.2,
          life: maxLife,
          maxLife,
          color: pal[Math.floor(Math.random() * pal.length)],
          speck,
        });
      }
    }

    function stepAndDraw(dt: number): void {
      if (!ctx || !canvas) return;
      ctx.clearRect(0, 0, width, height);
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.life -= dt;
        if (p.life <= 0) {
          particles.splice(i, 1);
          continue;
        }
        const drag = Math.pow(0.08, dt);
        p.vx *= drag;
        p.vy *= drag;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.radius += p.grow * dt;
        const frac = p.life / p.maxLife;
        const alpha = p.alpha * frac * frac;
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    function runTail(now: number): void {
      if (!particles.length) {
        rafId = 0;
        if (ctx) ctx.clearRect(0, 0, width, height);
        return;
      }
      const dt = Math.min(0.04, Math.max(0.004, (now - lastTime) / 1000));
      lastTime = now;
      stepAndDraw(dt);
      rafId = requestAnimationFrame(runTail);
    }

    function startTail(): void {
      if (rafId || !particles.length) return;
      lastTime = performance.now();
      rafId = requestAnimationFrame(runTail);
    }

    function clear(): void {
      cancelAnimationFrame(rafId);
      rafId = 0;
      particles = [];
      if (ctx) ctx.clearRect(0, 0, width, height);
    }

    function stopTail(): void {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }

    return { ensureCanvas, spawnTrail, spawnImpact, stepAndDraw, startTail, stopTail, clear };
  })();

  function ensureCowrieNodes(shells: number[] = [1, 0, 1, 0]): void {
    const arena = el("cowrieArena");
    const w = arena.clientWidth || 300;
    const spread = Math.min(54, Math.max(36, (w - 80) / 4));
    arena.innerHTML = "";
    CowrieDust.ensureCanvas(arena);
    const normalized = shells.length === 4 ? shells : [1, 0, 1, 0];
    cowrieNodes = normalized.map((isOpen, idx) => {
      const body = document.createElement("div");
      body.className = "cowrie-body";
      const shadow = document.createElement("div");
      shadow.className = "cowrie-shadow";
      const wrap = document.createElement("div");
      wrap.className = "cowrie-svg-wrap";
      wrap.innerHTML = cowrieFaceSVG(isOpen === 1);
      body.appendChild(shadow);
      body.appendChild(wrap);
      arena.appendChild(body);

      const restX = (idx - 1.5) * spread;
      body.style.transform = `translate3d(${restX}px, 0px, 0) rotate(${(idx - 1.5) * 8}deg)`;
      return { body, shadow, wrap, lastOpen: isOpen === 1 };
    });
  }

  function runCowriePhysicsThrow(
    surfaceKey: SurfaceKey,
    onSettled: (shells: number[]) => void,
    forcedShells: number[] | null = null
  ): void {
    cancelAnimationFrame(physicsRafId);
    CowrieDust.stopTail();
    const surfKey = validSurface(surfaceKey);
    const surf = SURFACES[surfKey];
    const arena = el("cowrieArena");
    arena.className = `cowrie-arena ${surf.css}`;
    CowrieDust.ensureCanvas(arena);
    Sound.throwStart();
    Sound.startRoll(surfKey);

    const W = arena.clientWidth || 300;
    const H = arena.clientHeight || 112;
    const halfW = W / 2;
    const halfH = H / 2;
    const r = 19;
    const rx = Math.max(40, W / 2 - r - 8);
    const ry = Math.max(20, H / 2 - r - 6);
    const GRAVITY = 1180;
    const surfPitchBoost = surfKey === "brass" ? 260 : surfKey === "wood" ? 80 : -45;

    if (cowrieNodes.length !== 4) ensureCowrieNodes(forcedShells || [1, 0, 1, 0]);

    const bodies = [0, 1, 2, 3].map((i) => {
      const startX = (i - 1.5) * 32 + (Math.random() - 0.5) * 20;
      const startY = (Math.random() - 0.5) * 16;
      return {
        x: Math.max(-rx * 0.7, Math.min(rx * 0.7, startX)),
        y: Math.max(-ry * 0.6, Math.min(ry * 0.6, startY)),
        z: 24 + Math.random() * 24,
        vx: (Math.random() - 0.5) * 560,
        vy: (Math.random() - 0.5) * 380,
        vz: 110 + Math.random() * 160,
        angle: Math.random() * 360,
        omega: (Math.random() - 0.5) * 900,
        flipPhase: Math.random() * Math.PI * 2,
        flipSpeed: (Math.random() < 0.5 ? 1 : -1) * (15 + Math.random() * 14),
      };
    });

    let prevTime = performance.now();
    const startTime = prevTime;
    const dustCooldown = [0, 0, 0, 0];

    function step(now: number): void {
      const dt = Math.min(0.024, Math.max(0, (now - prevTime) / 1000));
      prevTime = now;

      let groundEnergy = 0;

      for (let i = 0; i < 4; i++) {
        const b = bodies[i];
        b.vz -= GRAVITY * dt;
        b.z += b.vz * dt;

        if (b.z <= 0) {
          b.z = 0;
          if (Math.abs(b.vz) > 48) {
            const impactNorm = Math.min(1, Math.abs(b.vz) / 320);
            Sound.clack(impactNorm, surfPitchBoost);
            CowrieDust.spawnImpact(halfW + b.x, halfH + b.y + 8, surfKey, impactNorm);
            b.vz = -b.vz * surf.restitution;
            b.vx *= 0.88;
            b.vy *= 0.88;
            b.flipPhase += (Math.random() - 0.5) * 0.85;
          } else {
            b.vz = 0;
          }
        }

        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.angle += b.omega * dt;

        if (b.z > 0) {
          b.flipPhase += b.flipSpeed * dt;
          b.vx *= 0.994;
          b.vy *= 0.994;
        } else {
          const f = Math.pow(surf.friction, dt * 60);
          b.vx *= f;
          b.vy *= f;
          b.omega *= f;
          b.flipSpeed *= 0.72;
          const spd = Math.hypot(b.vx, b.vy);
          if (spd > 14) {
            groundEnergy += Math.min(1, spd / 250);
            dustCooldown[i] -= dt;
            if (spd > 28 && dustCooldown[i] <= 0) {
              dustCooldown[i] = spd > 150 ? 0.024 : 0.042;
              CowrieDust.spawnTrail(halfW + b.x, halfH + b.y + 7, b.vx, b.vy, surfKey, Math.min(1, spd / 260));
            }
          }
          if (Math.abs(b.vx) < 6 && Math.abs(b.vy) < 6) {
            b.vx = 0;
            b.vy = 0;
          }
          if (Math.abs(b.omega) < 12) b.omega = 0;
        }

        const normDistSq = (b.x * b.x) / (rx * rx) + (b.y * b.y) / (ry * ry);
        if (normDistSq > 1) {
          const scale = 1 / Math.sqrt(normDistSq);
          b.x *= scale;
          b.y *= scale;

          let nx = b.x / (rx * rx);
          let ny = b.y / (ry * ry);
          const nLen = Math.hypot(nx, ny) || 1;
          nx /= nLen;
          ny /= nLen;

          const vn = b.vx * nx + b.vy * ny;
          if (vn > 0) {
            b.vx -= (1 + surf.wallRestitution) * vn * nx;
            b.vy -= (1 + surf.wallRestitution) * vn * ny;
            b.omega += (b.vx * ny - b.vy * nx) * 0.85;
            b.flipPhase += (Math.random() - 0.5) * 0.45;
            Sound.clack(vn / 300, 120 + surfPitchBoost);
            if (vn > 40) {
              CowrieDust.spawnImpact(halfW + b.x + nx * 10, halfH + b.y + ny * 8, surfKey, Math.min(0.85, vn / 280));
            }
          }
        }
      }

      const minDist = r * 1.95;
      for (let i = 0; i < 4; i++) {
        for (let j = i + 1; j < 4; j++) {
          const a = bodies[i];
          const b = bodies[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.hypot(dx, dy) || 0.01;
          if (dist < minDist && Math.abs(a.z - b.z) < 22) {
            const nx = dx / dist;
            const ny = dy / dist;
            const overlap = (minDist - dist) * 0.5;
            a.x -= nx * overlap;
            a.y -= ny * overlap;
            b.x += nx * overlap;
            b.y += ny * overlap;

            const velAlongNormal = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
            if (velAlongNormal < 0) {
              const imp = -(1 + 0.8) * velAlongNormal * 0.5;
              a.vx -= imp * nx;
              a.vy -= imp * ny;
              b.vx += imp * nx;
              b.vy += imp * ny;
              a.omega += imp * 1.4;
              b.omega -= imp * 1.4;
              a.flipPhase += (Math.random() - 0.5) * 0.5;
              b.flipPhase += (Math.random() - 0.5) * 0.5;
              Sound.clack(Math.abs(velAlongNormal) / 280, 260 + surfPitchBoost);
              if (Math.abs(velAlongNormal) > 55) {
                CowrieDust.spawnImpact(
                  halfW + (a.x + b.x) * 0.5,
                  halfH + (a.y + b.y) * 0.5 + 4,
                  surfKey,
                  Math.min(0.6, Math.abs(velAlongNormal) / 320)
                );
              }
            }
          }
        }
      }

      Sound.updateRoll(Math.min(1, groundEnergy / 2.2), surfKey);
      CowrieDust.stepAndDraw(dt);

      let allRested = true;
      for (let i = 0; i < 4; i++) {
        const b = bodies[i];
        const node = cowrieNodes[i];
        if (b.z > 0.5 || b.vz !== 0 || Math.hypot(b.vx, b.vy) > 10 || Math.abs(b.omega) > 18) {
          allRested = false;
        }

        const cosFlip = Math.cos(b.flipPhase);
        const isOpen = cosFlip >= 0;
        if (isOpen !== node.lastOpen) {
          node.lastOpen = isOpen;
          node.wrap.innerHTML = cowrieFaceSVG(isOpen);
        }

        const zLift = b.z * 0.72;
        const scaleZ = 1 + b.z / 130;
        const flipScaleX = b.z > 2 ? Math.max(0.28, Math.abs(cosFlip)) : 1;

        node.body.style.transform = `translate3d(${b.x.toFixed(1)}px, ${b.y.toFixed(1)}px, 0)`;
        node.shadow.style.transform = `translate3d(${(b.z * 0.22).toFixed(1)}px, ${(b.z * 0.35).toFixed(1)}px, 0) scale(${Math.max(0.55, 1 - b.z / 110).toFixed(2)})`;
        node.shadow.style.opacity = Math.max(0.2, 0.55 - b.z / 120).toFixed(2);
        node.wrap.style.transform = `translate3d(0, ${(-zLift).toFixed(1)}px, 0) rotate(${b.angle.toFixed(1)}deg) scale(${(scaleZ * flipScaleX).toFixed(2)}, ${scaleZ.toFixed(2)})`;
      }

      if (allRested || now - startTime > 1650) {
        Sound.stopRoll();
        CowrieDust.startTail();
        const shells = bodies.map((b, i) => {
          const node = cowrieNodes[i];
          const finalOpen = forcedShells ? forcedShells[i] === 1 : node.lastOpen;
          if (finalOpen !== node.lastOpen) {
            node.lastOpen = finalOpen;
            node.wrap.innerHTML = cowrieFaceSVG(finalOpen);
          }
          node.shadow.style.transform = "translate3d(0,0,0) scale(1)";
          node.shadow.style.opacity = "0.5";
          node.wrap.style.transform = `translate3d(0,0,0) rotate(${b.angle.toFixed(1)}deg) scale(1,1)`;
          return finalOpen ? 1 : 0;
        });
        physicsRafId = 0;
        onSettled(shells);
        return;
      }

      physicsRafId = requestAnimationFrame(step);
    }

    physicsRafId = requestAnimationFrame(step);
  }

  /* =========================================================
     5. LEADERBOARD
     ========================================================= */
  function recordMatchToLeaderboard(st: GameState): void {
    const lb = safeReadJSON<Record<string, LeaderboardEntry>>(LB_KEY) || {};
    st.activeOrder.forEach((pid) => {
      const p = st.players[pid];
      if (!p) return;
      const trimmed = p.name.trim() || SEATS[pid].en;
      const key = trimmed.toLowerCase();
      if (!lb[key]) lb[key] = { name: trimmed, games: 0, wins: 0, cuts: 0 };
      lb[key].name = trimmed;
      lb[key].games += 1;
      lb[key].cuts += p.cuts;
      if (st.winnerId === pid) lb[key].wins += 1;
    });
    safeWriteJSON(LB_KEY, lb);
  }

  function renderLeaderboard(): void {
    const lb = Object.values(safeReadJSON<Record<string, LeaderboardEntry>>(LB_KEY) || {}).sort(
      (a, b) => b.wins - a.wins || b.cuts - a.cuts
    );
    const box = el("lbContent");
    if (lb.length === 0) {
      box.innerHTML = `<p style="color:var(--chalk-soft);">${t(
        "No matches yet.",
        "ఇంకా మ్యాచ్‌లు లేవు."
      )}</p>`;
      return;
    }
    box.innerHTML = `
      <table class="data-table">
        <thead>
          <tr><th>#</th><th>${t("Player", "ఆటగాడు")}</th><th>${t("Wins", "గెలుపులు")}</th><th>${t(
            "Games",
            "ఆటలు"
          )}</th><th>${t("Cuts", "కట్స్")}</th></tr>
        </thead>
        <tbody>
          ${lb
            .map(
              (r, i) => `
            <tr>
              <td>${i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : i + 1}</td>
              <td><strong>${esc(r.name)}</strong></td>
              <td><strong>${r.wins}</strong></td>
              <td>${r.games}</td>
              <td>${r.cuts}</td>
            </tr>
          `
            )
            .join("")}
        </tbody>
      </table>`;
  }

  /* =========================================================
     6. GAME ENGINE & PERSISTENCE (AUTO-SAVE)
     ========================================================= */
  let chosenSize: BoardSize = 5;
  const setupDraft: Record<SeatId, SetupDraftEntry> = {
    red: { name: t("Player 1", "ఆటగాడు 1"), token: "chinta", mode: "human" },
    yellow: { name: t("Player 2", "ఆటగాడు 2"), token: "katte", mode: "human" },
    blue: { name: t("Player 3", "ఆటగాడు 3"), token: "rallu", mode: "human" },
    green: { name: t("Player 4", "ఆటగాడు 4"), token: "gaju", mode: "human" },
  };

  let state: GameState | null = null;
  let selectedCoinId: string | null = null;
  let isAnimating = false;
  let trailCellKey: string | null = null;
  let botTimer: number | undefined;
  let animTimer: number | undefined;
  let hopRafId = 0;
  let pendingAnimFinalize: (() => void) | null = null;

  function syncModeButtons(): void {
    el("modeBtn5").classList.toggle("selected", chosenSize === 5);
    el("modeBtn7").classList.toggle("selected", chosenSize === 7);
  }

  function stopAllTimers(finalizePending = false): void {
    clearTimeout(botTimer);
    clearTimeout(animTimer);
    botTimer = undefined;
    animTimer = undefined;
    cancelAnimationFrame(physicsRafId);
    cancelAnimationFrame(hopRafId);
    Sound.stopRoll();
    CowrieDust.clear();
    physicsRafId = 0;
    hopRafId = 0;
    isAnimating = false;
    trailCellKey = null;
    if (finalizePending && pendingAnimFinalize) {
      const fn = pendingAnimFinalize;
      pendingAnimFinalize = null;
      fn();
    } else {
      pendingAnimFinalize = null;
    }
  }

  function persistActiveGame(): void {
    if (!state) return;
    if (state.mode === "local") {
      if (state.phase === "ended") safeWriteJSON(LOCAL_SAVE_KEY, null);
      else safeWriteJSON(LOCAL_SAVE_KEY, state);
    } else if (state.mode === "online") {
      saveOnlineSession();
    }
  }

  function createMatchState(
    customDraft: Partial<Record<SeatId, SetupDraftEntry>> | null = null,
    customSize: BoardSize | null = null,
    mode: "local" | "online" = "local"
  ): GameState {
    const size: BoardSize = customSize === 7 ? 7 : customSize === 5 ? 5 : chosenSize;
    const draft = customDraft || setupDraft;
    const modeCfg = MODES[size];
    const players: Partial<Record<SeatId, Player>> = {};
    const activeOrder = SEAT_ORDER.filter((sid) => draft[sid] && draft[sid]!.mode !== "off");

    const slotAssignment: Partial<Record<SeatId, SeatId>> = {};
    if (activeOrder.length === 2) {
      const [p1, p2] = activeOrder;
      slotAssignment[p1] = p1;
      slotAssignment[p2] = OPPOSITE_SLOT[p1];
    } else {
      activeOrder.forEach((sid) => {
        slotAssignment[sid] = sid;
      });
    }

    const slotToPlayer: Partial<Record<SeatId, SeatId>> = {};
    activeOrder.forEach((sid) => {
      const d = draft[sid]!;
      const bSlot = slotAssignment[sid]!;
      players[sid] = {
        id: sid,
        boardSlot: bSlot,
        name: (d.name || "").trim() || SEATS[sid].en,
        token: validToken(d.token),
        mode: d.mode,
        hasCaptured: false,
        cuts: 0,
        coins: Array.from({ length: modeCfg.coinsPerPlayer }, (_, idx) => ({
          id: `${sid}-${idx + 1}`,
          num: idx + 1,
          playerId: sid,
          status: "home" as CoinStatus,
          routeIndex: null,
        })),
      };
      slotToPlayer[bSlot] = sid;
    });

    const oppMsg = activeOrder.length === 2 ? t(" (Opposite)", " (ఎదురెదురు)") : "";
    const modeLbl = t(modeCfg.labelEn, modeCfg.labelTe);

    return {
      mode,
      size,
      surface: validSurface(el<HTMLSelectElement>("optPhysicsSurface").value),
      captureGate: el<HTMLInputElement>("optCaptureGate").checked,
      exactFinish: el<HTMLInputElement>("optExactFinish").checked,
      activeOrder,
      slotToPlayer,
      players,
      turnIndex: 0,
      turnNumber: 1,
      phase: "await_throw",
      streakNum: null,
      streakCount: 0,
      lastThrow: null,
      winnerId: null,
      logs: [`${modeLbl} ${t("started", "ప్రారంభమైంది")}${oppMsg}`],
    };
  }

  const curPlayer = (): Player => state!.players[state!.activeOrder[state!.turnIndex]]!;
  const curModeCfg = () => MODES[state!.size];
  const curRoutes = () => ROUTES_BY_SIZE[state!.size];

  function isSafe(key: string): boolean {
    const cfg = curModeCfg();
    return key === cfg.centerKey || cfg.safeX.has(key);
  }

  function getStepSequence(player: Player, fromIdx: number, steps: number): number[] | null {
    const cfg = curModeCfg();
    const seq: number[] = [];
    for (let s = 1; s <= steps; s++) {
      if (
        state!.captureGate &&
        !player.hasCaptured &&
        fromIdx <= cfg.outerEndIndex &&
        fromIdx + s > cfg.outerEndIndex
      ) {
        seq.push((fromIdx + s) % (cfg.outerEndIndex + 1));
      } else {
        const next = fromIdx + s;
        if (next > cfg.finishIndex) {
          if (state!.exactFinish) return null;
          if (seq[seq.length - 1] !== cfg.finishIndex) seq.push(cfg.finishIndex);
          break;
        }
        seq.push(next);
      }
    }
    return seq;
  }

  function getLegalActions(): LegalActions {
    if (!state || state.phase !== "await_move" || !state.lastThrow) {
      return { canRelease: 0, moves: [] };
    }
    const p = curPlayer();
    const cfg = curModeCfg();
    const routes = curRoutes();
    const { steps } = state.lastThrow;

    const entryCount = cfg.entryMap[steps] || 0;
    const homeCoins = p.coins.filter((c) => c.status === "home");
    const canRelease = entryCount > 0 && homeCoins.length > 0 ? Math.min(entryCount, homeCoins.length) : 0;

    const moves: LegalMove[] = [];
    p.coins.forEach((c) => {
      if (c.status !== "active" || c.routeIndex === null) return;
      const seq = getStepSequence(p, c.routeIndex, steps);
      if (!seq || seq.length === 0) return;
      const destIdx = seq[seq.length - 1];
      const pt = routes[p.boardSlot][destIdx];
      const destKey = `${pt[0]},${pt[1]}`;

      let wouldCut = false;
      if (!isSafe(destKey)) {
        for (const oid of state!.activeOrder) {
          if (oid === p.id) continue;
          const opp = state!.players[oid];
          if (!opp) continue;
          if (
            opp.coins.some(
              (oc) =>
                oc.status === "active" &&
                oc.routeIndex !== null &&
                `${routes[opp.boardSlot][oc.routeIndex][0]},${routes[opp.boardSlot][oc.routeIndex][1]}` ===
                  destKey
            )
          ) {
            wouldCut = true;
            break;
          }
        }
      }

      moves.push({
        coinId: c.id,
        fromIdx: c.routeIndex,
        seq,
        destIdx,
        destKey,
        wouldCut,
        wouldFinish: destIdx === cfg.finishIndex,
      });
    });

    return { canRelease, moves };
  }

  function logMsg(msg: string): void {
    if (!state) return;
    state.logs.unshift(msg);
    if (state.logs.length > 35) state.logs.pop();
  }

  function advanceTurn(keepLastThrow = false): void {
    if (!state) return;
    state.turnIndex = (state.turnIndex + 1) % state.activeOrder.length;
    state.turnNumber += 1;
    state.phase = "await_throw";
    state.streakNum = null;
    state.streakCount = 0;
    if (!keepLastThrow) state.lastThrow = null;
  }

  function applyThrow(shells: number[], playSounds = true): void {
    if (!state) return;
    const p = curPlayer();
    const openCount = shells.reduce((a, b) => a + b, 0);
    const outcome = COWRIE_OUTCOMES[openCount] || COWRIE_OUTCOMES[0];
    state.lastThrow = { shells, openCount, ...outcome, busted: false };

    if (outcome.special) {
      if (state.streakNum === outcome.steps) state.streakCount += 1;
      else {
        state.streakNum = outcome.steps;
        state.streakCount = 1;
      }

      if (state.streakCount >= 3) {
        state.lastThrow.busted = true;
        if (playSounds) Sound.miss();
        logMsg(`💥 ${p.name}: 3× ${t(outcome.en, outcome.te)} (${outcome.steps}) — ${t("Skip", "మిస్")}`);
        advanceTurn(true);
        return;
      }
    } else {
      state.streakNum = null;
      state.streakCount = 0;
    }

    state.phase = "await_move";
    const legal = getLegalActions();

    if (legal.canRelease === 0 && legal.moves.length === 0) {
      logMsg(`🐚 ${p.name}: ${t(outcome.en, outcome.te)} (${outcome.steps}) — ${t("No move", "మూవ్ లేదు")}`);
      if (outcome.extraTurn) {
        state.phase = "await_throw";
        logMsg(`🎁 ${p.name}: ${t("Extra turn", "ఎక్స్‌ట్రా టర్న్")}`);
        if (playSounds && outcome.special) Sound.specialRoll(outcome.steps);
      } else {
        advanceTurn(true);
        if (playSounds) Sound.turnSwitch();
      }
      return;
    }

    logMsg(
      `🐚 ${p.name}: ${t(outcome.en, outcome.te)} (${outcome.steps})${
        outcome.extraTurn ? t(" • Extra", " • ఎక్స్‌ట్రా") : ""
      }`
    );
    if (playSounds && outcome.special) Sound.specialRoll(outcome.steps);
  }

  function resolveCuts(player: Player, key: string): string[] {
    if (!state || isSafe(key)) return [];
    const routes = curRoutes();
    const hits: string[] = [];
    for (const oid of state.activeOrder) {
      if (oid === player.id) continue;
      const opp = state.players[oid];
      if (!opp) continue;
      opp.coins.forEach((oc) => {
        if (oc.status !== "active" || oc.routeIndex === null) return;
        const pt = routes[opp.boardSlot][oc.routeIndex];
        if (`${pt[0]},${pt[1]}` === key) {
          oc.status = "home";
          oc.routeIndex = null;
          hits.push(`${opp.name} #${oc.num}`);
        }
      });
    }
    if (hits.length > 0) {
      player.hasCaptured = true;
      player.cuts += hits.length;
    }
    return hits;
  }

  function flashCellClass(key: string, cls: string, durMs = 400): void {
    const cell = document.querySelector(`.cell[data-coord="${key}"]`);
    if (!cell) return;
    cell.classList.remove(cls);
    void (cell as HTMLElement).offsetWidth;
    cell.classList.add(cls);
    setTimeout(() => cell.classList.remove(cls), durMs);
  }

  function playReleaseAnimation(onDone?: () => void): boolean {
    const legal = getLegalActions();
    if (!state || legal.canRelease <= 0) return false;

    const p = curPlayer();
    const routes = curRoutes();
    const homeCoins = p.coins.filter((c) => c.status === "home");
    const count = Math.min(legal.canRelease, homeCoins.length);
    const coinsToRelease = homeCoins.slice(0, count);

    isAnimating = true;
    selectedCoinId = null;
    let idx = 0;

    function finalizeRelease(silent = false): void {
      pendingAnimFinalize = null;
      if (!state) return;
      for (const coin of coinsToRelease) {
        coin.status = "active";
        coin.routeIndex = 0;
      }
      trailCellKey = null;
      const startPt = routes[p.boardSlot][0];
      const startKey = `${startPt[0]},${startPt[1]}`;
      const hits = resolveCuts(p, startKey);
      logMsg(`✨ ${p.name}: ${count} ${t("entered", "దిగాయి")}`);
      if (hits.length) {
        if (!silent) {
          Sound.cut();
          flashCellClass(startKey, "cut-shockwave", 560);
        }
        logMsg(`⚔️ ${t("Cut!", "కట్!")} ${p.name} → ${hits.join(", ")}`);
      }
      if (state.lastThrow?.extraTurn || hits.length > 0) state.phase = "await_throw";
      else advanceTurn();
      isAnimating = false;
      persistActiveGame();
      renderGame();
      if (onDone) onDone();
    }

    pendingAnimFinalize = () => finalizeRelease(true);

    function releaseNext(): void {
      if (idx < count) {
        const coin = coinsToRelease[idx];
        coin.status = "active";
        coin.routeIndex = 0;
        const pt = routes[p.boardSlot][0];
        const startKey = `${pt[0]},${pt[1]}`;
        trailCellKey = startKey;
        Sound.release();
        renderGame();
        flashCellClass(startKey, "touched-flash", 320);
        idx += 1;
        animTimer = window.setTimeout(releaseNext, 145);
      } else {
        finalizeRelease(false);
      }
    }

    releaseNext();
    return true;
  }

  function animateArcHop(
    coinId: string,
    fromKey: string,
    toKey: string,
    durMs: number,
    onComplete: () => void
  ): void {
    const fromCell = document.querySelector(`.cell[data-coord="${fromKey}"]`);
    const toTok = document.querySelector(`[data-coin-id="${coinId}"]`) as HTMLElement | null;
    if (!fromCell || !toTok) {
      onComplete();
      return;
    }
    const fRect = fromCell.getBoundingClientRect();
    const tRect = toTok.getBoundingClientRect();
    if (fRect.width === 0 || tRect.width === 0) {
      onComplete();
      return;
    }
    const dx = fRect.left + fRect.width / 2 - (tRect.left + tRect.width / 2);
    const dy = fRect.top + fRect.height / 2 - (tRect.top + tRect.height / 2);

    toTok.classList.add("airborne");
    const startT = performance.now();

    function frame(now: number): void {
      const p = Math.min(1, (now - startT) / durMs);
      const ease = 1 - (1 - p) * (1 - p);
      const cx = dx * (1 - ease);
      const cy = dy * (1 - ease);
      const arcZ = Math.sin(p * Math.PI) * 18;
      const sc = 1 + (arcZ / 18) * 0.22;
      toTok!.style.transform = `translate3d(${cx.toFixed(1)}px, ${(cy - arcZ).toFixed(1)}px, 0) scale(${sc.toFixed(2)})`;

      if (p < 1) {
        hopRafId = requestAnimationFrame(frame);
      } else {
        hopRafId = 0;
        toTok!.style.transform = "";
        toTok!.classList.remove("airborne");
        onComplete();
      }
    }
    hopRafId = requestAnimationFrame(frame);
  }

  function playMoveAnimation(
    coinId: string,
    onDone?: () => void,
    opts: { skipLeaderboard?: boolean } = {}
  ): boolean {
    if (!state) return false;
    const legal = getLegalActions();
    const move = legal.moves.find((m) => m.coinId === coinId);
    if (!move) return false;

    const p = curPlayer();
    const routes = curRoutes();
    const coin = p.coins.find((c) => c.id === coinId);
    if (!coin || coin.routeIndex === null) return false;
    const seq = move.seq;
    const hopMs = seq.length >= 8 ? 125 : 155;
    const touchPauseMs = 60;

    isAnimating = true;
    selectedCoinId = null;
    let stepIdx = 0;

    function finalizeMove(silent = false): void {
      pendingAnimFinalize = null;
      if (!state || !coin) return;
      coin.routeIndex = move!.destIdx;
      trailCellKey = null;

      if (move!.wouldFinish) {
        coin.status = "finished";
        logMsg(`🌟 ${p.name} #${coin.num} ${t("finished!", "భండారం చేరింది!")}`);
        if (p.coins.every((c) => c.status === "finished")) {
          state.winnerId = p.id;
          state.phase = "ended";
          logMsg(`🏆 ${p.name} ${t("wins!", "గెలిచారు!")}`);
          if (!silent) {
            Sound.win();
          }
          if (!opts.skipLeaderboard) recordMatchToLeaderboard(state);
          isAnimating = false;
          persistActiveGame();
          renderGame();
          if (onDone) onDone();
          return;
        }
        if (!silent) Sound.finish();
      } else {
        logMsg(`➜ ${p.name} #${coin.num}: +${seq.length}`);
      }

      const hits = move!.wouldFinish ? [] : resolveCuts(p, move!.destKey);
      if (hits.length) {
        if (!silent) Sound.cut();
        logMsg(`⚔️ ${t("Cut!", "కట్!")} ${p.name} → ${hits.join(", ")}`);
      }

      if (state.lastThrow?.extraTurn || hits.length > 0) state.phase = "await_throw";
      else {
        advanceTurn();
        if (!silent) Sound.turnSwitch();
      }

      isAnimating = false;
      persistActiveGame();
      renderGame();
      if (!silent && hits.length) flashCellClass(move!.destKey, "cut-shockwave", 560);
      if (onDone) onDone();
    }

    pendingAnimFinalize = () => finalizeMove(true);

    function stepNext(): void {
      if (stepIdx < seq.length && coin && coin.routeIndex !== null) {
        const prevPt = routes[p.boardSlot][coin.routeIndex];
        const prevKey = `${prevPt[0]},${prevPt[1]}`;

        const nextIdx = seq[stepIdx];
        coin.routeIndex = nextIdx;
        const nextPt = routes[p.boardSlot][nextIdx];
        const nextKey = `${nextPt[0]},${nextPt[1]}`;
        trailCellKey = nextKey;

        renderGame();

        animateArcHop(coin.id, prevKey, nextKey, hopMs, () => {
          Sound.stepTouch(stepIdx);
          flashCellClass(nextKey, "touched-flash", 320);
          stepIdx += 1;
          animTimer = window.setTimeout(stepNext, touchPauseMs);
        });
      } else {
        finalizeMove(false);
      }
    }

    stepNext();
    return true;
  }

  function chooseBotAction(): { kind: "release" } | { kind: "move"; coinId: string } | null {
    if (!state) return null;
    const p = curPlayer();
    const legal = getLegalActions();
    let best: { kind: "release" } | { kind: "move"; coinId: string } | null = null;
    let bestScore = -Infinity;

    if (legal.canRelease > 0) {
      const activeN = p.coins.filter((c) => c.status === "active").length;
      const sc = legal.canRelease * 40 + (activeN === 0 ? 90 : 14);
      if (sc > bestScore) {
        bestScore = sc;
        best = { kind: "release" };
      }
    }

    legal.moves.forEach((m) => {
      let sc = m.destIdx * 1.4;
      if (m.wouldFinish) sc += 220;
      if (m.wouldCut) sc += !p.hasCaptured && state!.captureGate ? 180 : 140;
      if (isSafe(m.destKey)) sc += 32;
      sc += Math.random() * 4;
      if (sc > bestScore) {
        bestScore = sc;
        best = { kind: "move", coinId: m.coinId };
      }
    });

    return best;
  }

  /* =========================================================
     7. ONLINE MULTIPLAYER (FIREBASE FIRESTORE REAL-TIME)
     Works everywhere: Vercel, AI Studio, mobile, multi-tab
     ========================================================= */
  // Use sessionStorage so two tabs in the same browser get unique player tokens & never collide
  let persistentToken = safeReadSessionJSON<string>(CLIENT_TOKEN_KEY);
  if (!persistentToken || !/^[a-zA-Z0-9_-]{4,32}$/.test(persistentToken)) {
    persistentToken =
      "sv-" +
      Math.random().toString(36).slice(2, 10) +
      Date.now().toString(36).slice(-4);
    safeWriteSessionJSON(CLIENT_TOKEN_KEY, persistentToken);
  }

  const Net = {
    isHost: false,
    roomCode: null as string | null,
    mySeatId: null as SeatId | null,
    myToken: persistentToken,
    connected: false,
    connecting: false,
    userLeftExplicitly: false,
    sessionGen: 0,
    roomUnsub: null as Unsubscribe | null,
    actionsUnsub: null as Unsubscribe | null,
    processedActionIds: new Set<string>(),
    roomSeq: 0,
    lastSeenSeq: -1,
    reconnectAttempts: 0,
    reconnectTimer: undefined as number | undefined,
    connectTimeoutTimer: undefined as number | undefined,
    lobbySlots: {} as Partial<Record<SeatId, LobbySlot>>,
  };
  let celebratedWinnerKey: string | null = null;

  function sanitizeFirestoreObj<T>(val: T): T {
    return JSON.parse(JSON.stringify(val)) as T;
  }

  function sanitizeNetName(raw: unknown, fallback: string): string {
    const cleaned = String(raw ?? "")
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .trim()
      .slice(0, 16);
    return cleaned || fallback;
  }

  function sanitizeRef(raw: unknown): string {
    return String(raw ?? "")
      .replace(/[^a-zA-Z0-9_-]/g, "")
      .slice(0, 32);
  }

  function setOnlineActionButtonsDisabled(disabled: boolean): void {
    const createBtn = el<HTMLButtonElement>("btnCreateOnlineRoom");
    const joinBtn = el<HTMLButtonElement>("btnJoinOnlineRoom");
    if (createBtn) createBtn.disabled = disabled;
    if (joinBtn) joinBtn.disabled = disabled;
  }

  function isAutoRejoinEnabled(): boolean {
    return el<HTMLInputElement>("netAutoRejoinOpt").checked;
  }

  function syncAutoRejoinCheckboxes(checked: boolean): void {
    el<HTMLInputElement>("netAutoRejoinOpt").checked = checked;
    el<HTMLInputElement>("optAutoRejoin").checked = checked;
  }

  function saveOnlineSession(): void {
    if (!Net.roomCode || Net.userLeftExplicitly) return;
    const session: SavedOnlineSession = {
      isHost: Net.isHost,
      roomCode: Net.roomCode,
      mySeatId: Net.mySeatId,
      name: sanitizeNetName(el<HTMLInputElement>("netPlayerName").value, "Player"),
      token: validToken(el<HTMLSelectElement>("netPlayerToken").value),
      lobbySlots: Net.lobbySlots,
      state: state && state.mode === "online" ? state : null,
      savedAt: Date.now(),
    };
    safeWriteSessionJSON(ONLINE_SAVE_KEY, session);
  }

  function clearOnlineSession(): void {
    safeWriteSessionJSON(ONLINE_SAVE_KEY, null);
    safeWriteJSON(ONLINE_SAVE_KEY, null);
  }

  function updateLiveNetBar(kind: string, text: string, showReconnectBtn = false): void {
    const bar = el("netLiveBar");
    if (!Net.roomCode && !(state && state.mode === "online")) {
      bar.className = "net-live-bar";
      el("btnHostBotTakeover").style.display = "none";
      el("btnManualReconnect").style.display = "none";
      return;
    }
    bar.className = `net-live-bar show ${kind}`;
    el("netLiveText").textContent = text;
    el("btnManualReconnect").style.display = showReconnectBtn ? "inline-flex" : "none";

    const cp = state && state.activeOrder.length > 0 ? curPlayer() : null;
    const showTakeover =
      Net.isHost &&
      Boolean(cp) &&
      state!.mode === "online" &&
      state!.phase !== "ended" &&
      cp!.mode === "human" &&
      cp!.id !== Net.mySeatId &&
      Boolean(Net.lobbySlots[cp!.id]) &&
      !Net.lobbySlots[cp!.id]!.connected;
    el("btnHostBotTakeover").style.display = showTakeover ? "inline-flex" : "none";
  }

  function genRoomCode(): string {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let out = "";
    for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  }

  function setNetBadge(txt: string): void {
    el("netStatusBadge").textContent = txt;
  }

  function stopNetTimers(): void {
    clearTimeout(Net.reconnectTimer);
    clearTimeout(Net.connectTimeoutTimer);
    Net.reconnectTimer = undefined;
    Net.connectTimeoutTimer = undefined;
  }

  function stopFirestoreListeners(): void {
    if (Net.roomUnsub) {
      try {
        Net.roomUnsub();
      } catch {}
      Net.roomUnsub = null;
    }
    if (Net.actionsUnsub) {
      try {
        Net.actionsUnsub();
      } catch {}
      Net.actionsUnsub = null;
    }
  }

  function buildFirestoreSlotsPayload(): Record<string, Record<string, unknown>> {
    const out: Record<string, Record<string, unknown>> = {};
    SEAT_ORDER.forEach((sid) => {
      const s = Net.lobbySlots[sid];
      if (!s) return;
      out[sid] = {
        seatId: s.seatId,
        name: sanitizeNetName(s.name, SEATS[s.seatId].en),
        token: validToken(s.token),
        playerToken: sanitizeRef(s.playerToken),
        isHost: Boolean(s.isHost),
        connected: Boolean(s.connected),
        lastSeen: Number(s.lastSeen) || Date.now(),
      };
    });
    return out;
  }

  async function hostUpdateRoomDoc(
    patch: {
      slotsOnly?: boolean;
      status?: "waiting" | "playing" | "ended" | "closed";
      gameState?: GameState | null;
      lastEvent?: Record<string, unknown> | null;
    }
  ): Promise<void> {
    if (!Net.isHost || !Net.roomCode || Net.userLeftExplicitly) return;
    const roomPath = `rooms/${Net.roomCode}`;
    const nextSeq = ++Net.roomSeq;
    const nextStatus =
      patch.status ||
      (state && state.mode === "online"
        ? state.phase === "ended"
          ? "ended"
          : "playing"
        : "waiting");
    const base: Record<string, unknown> = {
      slots: buildFirestoreSlotsPayload(),
      status: nextStatus,
      seq: nextSeq,
      updatedAt: serverTimestamp(),
    };
    if (!patch.slotsOnly) {
      base.state =
        patch.gameState !== undefined
          ? patch.gameState
            ? sanitizeFirestoreObj(patch.gameState)
            : null
          : state && state.mode === "online"
            ? sanitizeFirestoreObj(state)
            : null;
      base.lastEvent = patch.lastEvent ? sanitizeFirestoreObj(patch.lastEvent) : null;
    }
    try {
      await updateDoc(doc(db, "rooms", Net.roomCode), base);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, roomPath);
      } catch {
        // Surface connection status without crashing the UI loop
      }
      if (!Net.userLeftExplicitly) {
        handleNetworkLost(t("Sync delayed — retrying...", "సింక్ ఆలస్యం — మళ్ళీ..."));
      }
    }
  }

  async function writeGuestAction(
    roomCode: string,
    payload: {
      type: "HELLO" | "BYE" | "REQ_THROW" | "REQ_RELEASE" | "REQ_MOVE";
      seatId?: SeatId | null;
      name?: string | null;
      token?: TokenId | null;
      coinId?: string | null;
    }
  ): Promise<boolean> {
    const actionsPath = `rooms/${roomCode}/actions`;
    try {
      const data: Record<string, unknown> = {
        type: payload.type,
        joinRef: sanitizeRef(Net.myToken),
        createdAt: serverTimestamp(),
      };
      if (payload.seatId) data.seatId = payload.seatId;
      if (payload.name !== undefined && payload.name !== null) {
        data.name = sanitizeNetName(payload.name, "Player");
      }
      if (payload.token) data.token = validToken(payload.token);
      if (payload.coinId) data.coinId = String(payload.coinId).slice(0, 32);
      await addDoc(collection(db, "rooms", roomCode, "actions"), data);
      return true;
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, actionsPath);
      } catch {
        // Handled cleanly below
      }
      return false;
    }
  }

  function leaveOnlineRoomCleanly(): void {
    const leavingCode = Net.roomCode;
    const wasHost = Net.isHost;
    const wasSeat = Net.mySeatId;
    Net.userLeftExplicitly = true;
    Net.sessionGen += 1;
    stopNetTimers();
    stopFirestoreListeners();

    if (leavingCode) {
      if (wasHost) {
        void updateDoc(doc(db, "rooms", leavingCode), {
          slots: buildFirestoreSlotsPayload(),
          status: "closed",
          seq: ++Net.roomSeq,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      } else {
        void writeGuestAction(leavingCode, { type: "BYE", seatId: wasSeat });
      }
    }

    Net.isHost = false;
    Net.roomCode = null;
    Net.mySeatId = null;
    Net.connected = false;
    Net.connecting = false;
    Net.roomSeq = 0;
    Net.lastSeenSeq = -1;
    Net.processedActionIds.clear();
    Net.reconnectAttempts = 0;
    Net.lobbySlots = {};
    celebratedWinnerKey = null;
    Confetti.clear();
    setOnlineActionButtonsDisabled(false);
    el("netErr").textContent = "";
    if (state && state.mode === "online") {
      stopAllTimers();
      selectedCoinId = null;
      state = null;
      el("modalWinner").classList.remove("open");
      if (el("screen-game").classList.contains("active")) {
        showScreen("online");
      } else {
        el("btnRestart").style.display = "none";
        el("btnNavBoard").style.display = "none";
      }
    }
    clearOnlineSession();
    setNetBadge(t("⚪ Ready", "⚪ సిద్ధం"));
    updateLiveNetBar("", "");
    renderOnlineLobby();
  }

  function hostBroadcast(msg: any): void {
    if (!Net.isHost || !Net.roomCode || !msg || !msg.type) return;
    if (msg.type === "START_MATCH") {
      const next = msg.state as GameState;
      void hostUpdateRoomDoc({
        status: "playing",
        gameState: next,
        lastEvent: { seq: Net.roomSeq + 1, type: "START_MATCH", ts: Date.now() },
      });
      return;
    }
    if (msg.type === "STATE_SYNC") {
      const next = msg.state as GameState;
      void hostUpdateRoomDoc({
        status: next.phase === "ended" ? "ended" : "playing",
        gameState: next,
        lastEvent: { seq: Net.roomSeq + 1, type: "STATE_SYNC", ts: Date.now() },
      });
      return;
    }
    if (msg.type === "NET_THROW") {
      void hostUpdateRoomDoc({
        status: msg.nextState?.phase === "ended" ? "ended" : "playing",
        gameState: msg.nextState as GameState,
        lastEvent: {
          seq: Net.roomSeq + 1,
          type: "NET_THROW",
          shells: Array.isArray(msg.shells) ? msg.shells : [1, 0, 1, 0],
          ts: Date.now(),
        },
      });
      return;
    }
    if (msg.type === "NET_RELEASE") {
      void hostUpdateRoomDoc({
        status: msg.nextState?.phase === "ended" ? "ended" : "playing",
        gameState: msg.nextState as GameState,
        lastEvent: {
          seq: Net.roomSeq + 1,
          type: "NET_RELEASE",
          ts: Date.now(),
        },
      });
      return;
    }
    if (msg.type === "NET_MOVE") {
      void hostUpdateRoomDoc({
        status: msg.nextState?.phase === "ended" ? "ended" : "playing",
        gameState: msg.nextState as GameState,
        lastEvent: {
          seq: Net.roomSeq + 1,
          type: "NET_MOVE",
          coinId: String(msg.coinId || "").slice(0, 32),
          ts: Date.now(),
        },
      });
    }
  }

  function guestSend(msg: any, notifyOnFail = false): boolean {
    if (!Net.roomCode || Net.userLeftExplicitly || !msg || !msg.type) {
      if (notifyOnFail && !Net.userLeftExplicitly) {
        handleNetworkLost(t("Connection lost — reconnecting...", "కనెక్షన్ కట్ — మళ్ళీ కనెక్ట్ అవుతోంది..."));
      }
      return false;
    }
    if (msg.type === "REQ_THROW" || msg.type === "REQ_RELEASE" || msg.type === "REQ_MOVE") {
      const code = Net.roomCode;
      void writeGuestAction(code, {
        type: msg.type,
        seatId: Net.mySeatId,
        coinId: msg.coinId ? String(msg.coinId).slice(0, 32) : undefined,
      }).then((ok) => {
        if (!ok && notifyOnFail && !Net.userLeftExplicitly) {
          handleNetworkLost(t("Connection lost — reconnecting...", "కనెక్షన్ కట్ — మళ్ళీ కనెక్ట్ అవుతోంది..."));
        }
      });
      return true;
    }
    return true;
  }

  function handleNetworkLost(reasonText: string): void {
    if (Net.userLeftExplicitly || !Net.roomCode) return;
    Net.connected = false;
    Net.connecting = false;
    setOnlineActionButtonsDisabled(false);
    setNetBadge(t("🟡 Reconnecting...", "🟡 రీకనెక్ట్..."));
    updateLiveNetBar("warn", `🟡 ${reasonText}`, true);
    if (state && state.mode === "online") renderGame();
    scheduleAutoRejoin();
  }

  function scheduleAutoRejoin(): void {
    if (Net.userLeftExplicitly || !Net.roomCode || !isAutoRejoinEnabled()) return;
    clearTimeout(Net.reconnectTimer);
    const delayMs = Math.min(6000, 1500 + Net.reconnectAttempts * 1000);
    Net.reconnectTimer = window.setTimeout(() => {
      attemptReconnectNow();
    }, delayMs);
  }

  function attemptReconnectNow(): void {
    if (Net.userLeftExplicitly || !Net.roomCode) return;
    if (!navigator.onLine) {
      updateLiveNetBar("warn", t("🟡 Offline — game saved", "🟡 ఆఫ్‌లైన్ — ఆట సేవ్‌లో ఉంది"), true);
      scheduleAutoRejoin();
      return;
    }
    Net.reconnectAttempts += 1;
    updateLiveNetBar(
      "warn",
      t(`🟡 Reconnecting (#${Net.reconnectAttempts})...`, `🟡 రీకనెక్ట్ (#${Net.reconnectAttempts})...`),
      true
    );
    if (Net.isHost) openHostPeer(Net.roomCode, true);
    else connectGuestPeer(Net.roomCode, true);
  }

  function subscribeHostActions(roomCode: string, gen: number): void {
    if (Net.actionsUnsub) {
      try {
        Net.actionsUnsub();
      } catch {}
      Net.actionsUnsub = null;
    }
    const actionsPath = `rooms/${roomCode}/actions`;
    const q = query(
      collection(db, "rooms", roomCode, "actions"),
      orderBy("createdAt", "asc"),
      limit(50)
    );
    Net.actionsUnsub = onSnapshot(
      q,
      (snap) => {
        if (gen !== Net.sessionGen || Net.userLeftExplicitly || !Net.isHost) return;
        snap.docChanges().forEach((change) => {
          if (change.type !== "added") return;
          const docId = change.doc.id;
          if (Net.processedActionIds.has(docId)) return;
          Net.processedActionIds.add(docId);
          const data = change.doc.data() as Record<string, any>;
          handleHostActionDoc(data);
          void deleteDoc(change.doc.ref).catch(() => {});
        });
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, actionsPath);
        } catch {
          // Handle gracefully
        }
        if (gen === Net.sessionGen && !Net.userLeftExplicitly) {
          handleNetworkLost(t("Connection lost — reconnecting...", "కనెక్షన్ కట్ — మళ్ళీ కనెక్ట్..."));
        }
      }
    );
  }

  function handleHostActionDoc(msg: Record<string, any>): void {
    if (!msg || !msg.type) return;
    const joinRef = sanitizeRef(msg.joinRef);
    if (!joinRef) return;

    if (msg.type === "HELLO") {
      // Never allow a guest action to overwrite or hijack the host's red seat
      const existingSlot = SEAT_ORDER.map((sid) => Net.lobbySlots[sid]).find(
        (s): s is LobbySlot => Boolean(s && !s.isHost && s.playerToken === joinRef)
      );
      if (existingSlot) {
        existingSlot.connected = true;
        existingSlot.lastSeen = Date.now();
        existingSlot.name = sanitizeNetName(msg.name || existingSlot.name, existingSlot.name);
        existingSlot.token = validToken(msg.token || existingSlot.token);
        Sound.netJoin();
        if (state && state.mode === "online" && state.players[existingSlot.seatId]) {
          state.players[existingSlot.seatId]!.name = existingSlot.name;
          state.players[existingSlot.seatId]!.token = existingSlot.token;
          logMsg(`🟢 ${existingSlot.name} ${t("rejoined", "తిరిగి జాయిన్ అయ్యారు")}`);
          renderGame();
          updateLiveNetBar("ok", `🟢 ${existingSlot.name} ${t("rejoined", "తిరిగి జాయిన్ అయ్యారు")}`, false);
        }
        saveOnlineSession();
        renderOnlineLobby();
        void hostUpdateRoomDoc({
          slotsOnly: !(state && state.mode === "online"),
          gameState: state && state.mode === "online" ? state : null,
          lastEvent:
            state && state.mode === "online"
              ? { seq: Net.roomSeq + 1, type: "STATE_SYNC", ts: Date.now() }
              : null,
        });
        return;
      }

      if (state && state.mode === "online") return;

      const freeSeat = SEAT_ORDER.find((sid) => !Net.lobbySlots[sid]);
      if (!freeSeat) return;

      const newSlot: LobbySlot = {
        seatId: freeSeat,
        name: sanitizeNetName(msg.name, SEATS[freeSeat].en),
        token: validToken(msg.token || "rallu"),
        playerToken: joinRef,
        isHost: false,
        connected: true,
        lastSeen: Date.now(),
      };
      Net.lobbySlots[freeSeat] = newSlot;
      Sound.netJoin();
      saveOnlineSession();
      renderOnlineLobby();
      void hostUpdateRoomDoc({ slotsOnly: true });
      return;
    }

    if (msg.type === "BYE") {
      const slot = SEAT_ORDER.map((sid) => Net.lobbySlots[sid]).find(
        (s): s is LobbySlot => Boolean(s && !s.isHost && s.playerToken === joinRef)
      );
      if (!slot) return;
      slot.connected = false;
      slot.lastSeen = Date.now();
      Sound.netLeave();
      if (state && state.mode === "online") {
        logMsg(`👋 ${slot.name} ${t("left", "వెళ్లారు")}`);
        renderGame();
        updateLiveNetBar("warn", `🟡 ${slot.name} ${t("left", "వెళ్లారు")}`, false);
      }
      saveOnlineSession();
      renderOnlineLobby();
      void hostUpdateRoomDoc({ slotsOnly: true });
      return;
    }

    if (!state || state.mode !== "online" || isAnimating || state.phase === "ended") return;
    const senderSlot = SEAT_ORDER.map((sid) => Net.lobbySlots[sid]).find(
      (s): s is LobbySlot => Boolean(s && !s.isHost && s.playerToken === joinRef)
    );
    if (!senderSlot) return;
    if (curPlayer().id !== senderSlot.seatId) return;

    if (msg.type === "REQ_THROW" && state.phase === "await_throw") {
      hostRunOnlineThrow();
    } else if (msg.type === "REQ_RELEASE" && state.phase === "await_move") {
      if (getLegalActions().canRelease > 0) hostRunOnlineRelease();
    } else if (msg.type === "REQ_MOVE" && state.phase === "await_move") {
      const coinId = String(msg.coinId || "");
      if (getLegalActions().moves.some((m) => m.coinId === coinId)) {
        hostRunOnlineMove(coinId);
      }
    }
  }

  function formatFriendlyNetError(err: unknown, fallbackEn: string, fallbackTe: string): string {
    const raw = err instanceof Error ? err.message : String(err || "");
    if (raw.includes("permission-denied") || raw.includes("Missing or insufficient permissions")) {
      return t("Room access denied. Please retry.", "రూమ్ యాక్సెస్ లోపం. మళ్ళీ ప్రయత్నించండి.");
    }
    if (raw.includes("Quota exceeded")) {
      return t("Daily room limit reached. Try tomorrow.", "రోజువారీ పరిమితి పూర్తయింది.");
    }
    if (raw.includes("offline") || raw.includes("network")) {
      return t("No internet connection.", "ఇంటర్నెట్ కనెక్షన్ లేదు.");
    }
    return t(fallbackEn, fallbackTe);
  }

  function openHostPeer(code: string, isResume = false): void {
    el("netErr").textContent = "";
    stopNetTimers();
    stopFirestoreListeners();
    const gen = ++Net.sessionGen;
    Net.processedActionIds.clear();

    if (!isResume) {
      if (state && state.mode === "online") {
        stopAllTimers();
        selectedCoinId = null;
        state = null;
      }
      Net.lobbySlots = {};
      Net.roomSeq = 0;
    }

    Net.userLeftExplicitly = false;
    Net.isHost = true;
    Net.roomCode = code;
    Net.mySeatId = "red";
    Net.connected = false;
    Net.connecting = true;
    setOnlineActionButtonsDisabled(true);
    setNetBadge(
      isResume ? t("🟡 Restoring...", "🟡 రీస్టోర్ అవుతోంది...") : t("🟡 Creating...", "🟡 క్రియేట్ అవుతోంది...")
    );

    const myName = sanitizeNetName(el<HTMLInputElement>("netPlayerName").value, "Host");
    const myTok = validToken(el<HTMLSelectElement>("netPlayerToken").value);

    const createOrRestore = async () => {
      let targetCode = code;
      const roomRef = doc(db, "rooms", targetCode);

      if (isResume) {
        try {
          const snap = await getDoc(roomRef);
          if (gen !== Net.sessionGen || Net.userLeftExplicitly) return;
          if (snap.exists()) {
            const data = snap.data() as Record<string, any>;
            if (data.hostRef === Net.myToken && data.status !== "closed") {
              Net.roomSeq = Number(data.seq) || 0;
              Net.lobbySlots = (data.slots || {}) as Partial<Record<SeatId, LobbySlot>>;
              if (!Net.lobbySlots.red) {
                Net.lobbySlots.red = {
                  seatId: "red",
                  name: myName,
                  token: myTok,
                  playerToken: Net.myToken,
                  isHost: true,
                  connected: true,
                  lastSeen: Date.now(),
                };
              } else {
                Net.lobbySlots.red.connected = true;
                Net.lobbySlots.red.lastSeen = Date.now();
              }
              if (data.state && isValidGameState(data.state) && !state) {
                state = data.state;
              }
              await hostUpdateRoomDoc({ slotsOnly: true });
              Net.connected = true;
              Net.connecting = false;
              Net.reconnectAttempts = 0;
              setOnlineActionButtonsDisabled(false);
              setNetBadge(t("🟢 Room Live", "🟢 రూమ్ లైవ్"));
              saveOnlineSession();
              renderOnlineLobby();
              if (state && state.mode === "online") {
                buildMugguGrid();
                showScreen("game");
                el("cowrieArena").className = `cowrie-arena ${SURFACES[validSurface(state.surface)].css}`;
                ensureCowrieNodes(state.lastThrow?.shells || [1, 0, 1, 0]);
                renderGame();
                scheduleBot();
              }
              updateLiveNetBar("ok", `🟢 ${Net.roomCode} • ${t("Restored", "రీస్టోర్ అయింది")}`, false);
              subscribeHostActions(targetCode, gen);
              return;
            }
          }
        } catch (err) {
          try {
            handleFirestoreError(err, OperationType.GET, `rooms/${targetCode}`);
          } catch {}
        }
        // Fallback: generate a new room code if the old room was closed or purged
        targetCode = genRoomCode();
        Net.roomCode = targetCode;
      }

      Net.roomSeq = 0;
      Net.lobbySlots = {
        red: {
          seatId: "red",
          name: myName,
          token: myTok,
          playerToken: Net.myToken,
          isHost: true,
          connected: true,
          lastSeen: Date.now(),
        },
      };

      const createRef = doc(db, "rooms", targetCode);
      const createPayload = {
        roomCode: targetCode,
        hostRef: sanitizeRef(Net.myToken),
        status: "waiting",
        seq: 0,
        slots: buildFirestoreSlotsPayload(),
        state: null,
        lastEvent: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      try {
        await setDoc(createRef, createPayload);
      } catch (err) {
        if (gen !== Net.sessionGen || Net.userLeftExplicitly) return;
        Net.connecting = false;
        Net.roomCode = null;
        setOnlineActionButtonsDisabled(false);
        setNetBadge(t("🔴 Error", "🔴 లోపం"));
        el("netErr").textContent = formatFriendlyNetError(
          err,
          "Could not create room. Please try again.",
          "రూమ్ క్రియేట్ కాలేదు. మళ్ళీ ప్రయత్నించండి."
        );
        try {
          handleFirestoreError(err, OperationType.CREATE, `rooms/${targetCode}`);
        } catch {}
        return;
      }

      if (gen !== Net.sessionGen || Net.userLeftExplicitly) return;
      Net.connected = true;
      Net.connecting = false;
      Net.reconnectAttempts = 0;
      setOnlineActionButtonsDisabled(false);
      el("netErr").textContent = "";
      setNetBadge(t("🟢 Room Live", "🟢 రూమ్ లైవ్"));
      saveOnlineSession();
      renderOnlineLobby();
      updateLiveNetBar("ok", `🟢 ${Net.roomCode} • ${t("Live", "లైవ్")}`, false);
      subscribeHostActions(targetCode, gen);
    };

    void createOrRestore();
  }

  function connectGuestPeer(code: string, isResume = false): void {
    el("netErr").textContent = "";
    stopNetTimers();
    stopFirestoreListeners();
    const gen = ++Net.sessionGen;

    if (!isResume) {
      if (state && state.mode === "online") {
        stopAllTimers();
        selectedCoinId = null;
        state = null;
      }
      Net.lobbySlots = {};
      Net.lastSeenSeq = -1;
    }

    Net.userLeftExplicitly = false;
    Net.isHost = false;
    Net.roomCode = code;
    Net.connected = false;
    Net.connecting = true;
    setOnlineActionButtonsDisabled(true);
    setNetBadge(t("🟡 Connecting...", "🟡 కనెక్ట్ అవుతోంది..."));

    const myName = sanitizeNetName(el<HTMLInputElement>("netPlayerName").value, "Player");
    const myTok = validToken(el<HTMLSelectElement>("netPlayerToken").value);
    const roomRef = doc(db, "rooms", code);

    const joinFlow = async () => {
      let initialData: Record<string, any> | null = null;
      try {
        const snap = await getDoc(roomRef);
        if (gen !== Net.sessionGen || Net.userLeftExplicitly) return;
        if (!snap.exists()) {
          Net.connecting = false;
          Net.roomCode = null;
          setOnlineActionButtonsDisabled(false);
          clearOnlineSession();
          setNetBadge(t("🔴 Failed", "🔴 విఫలమైంది"));
          el("netErr").textContent = t(`Room ${code} not found.`, `రూమ్ ${code} దొరకలేదు.`);
          renderOnlineLobby();
          updateLiveNetBar("", "");
          return;
        }
        initialData = snap.data() as Record<string, any>;
      } catch (err) {
        if (gen !== Net.sessionGen || Net.userLeftExplicitly) return;
        Net.connecting = false;
        if (!isResume) Net.roomCode = null;
        setOnlineActionButtonsDisabled(false);
        setNetBadge(t("🔴 Error", "🔴 లోపం"));
        el("netErr").textContent = formatFriendlyNetError(
          err,
          "Could not reach room. Try again.",
          "రూమ్ చేరలేకపోయాం. మళ్ళీ ప్రయత్నించండి."
        );
        try {
          handleFirestoreError(err, OperationType.GET, `rooms/${code}`);
        } catch {}
        return;
      }

      if (initialData.status === "closed") {
        Net.connecting = false;
        Net.roomCode = null;
        setOnlineActionButtonsDisabled(false);
        clearOnlineSession();
        setNetBadge(t("🔴 Host Left", "🔴 Host వెళ్లారు"));
        el("netErr").textContent = t("Host closed the room.", "Host రూమ్ మూసివేశారు.");
        renderOnlineLobby();
        updateLiveNetBar("", "");
        return;
      }

      const initSlots = (initialData.slots || {}) as Partial<Record<SeatId, LobbySlot>>;
      const myExisting = SEAT_ORDER.map((sid) => initSlots[sid]).find(
        (s): s is LobbySlot => Boolean(s && !s.isHost && s.playerToken === Net.myToken)
      );

      if (!myExisting) {
        if (initialData.status !== "waiting") {
          Net.connecting = false;
          Net.roomCode = null;
          setOnlineActionButtonsDisabled(false);
          setNetBadge(t("🔴 Failed", "🔴 విఫలమైంది"));
          el("netErr").textContent = t("Match already started.", "ఆట ఇప్పటికే మొదలైంది.");
          return;
        }
        const freeSeat = SEAT_ORDER.find((sid) => !initSlots[sid]);
        if (!freeSeat) {
          Net.connecting = false;
          Net.roomCode = null;
          setOnlineActionButtonsDisabled(false);
          setNetBadge(t("🔴 Failed", "🔴 విఫలమైంది"));
          el("netErr").textContent = t("Room is full (4/4).", "రూమ్ నిండిపోయింది (4/4).");
          return;
        }
      }

      // Send HELLO so host assigns our seat (or marks us reconnected)
      const ok = await writeGuestAction(code, {
        type: "HELLO",
        name: myName,
        token: myTok,
      });
      if (gen !== Net.sessionGen || Net.userLeftExplicitly) return;
      if (!ok) {
        Net.connecting = false;
        if (!isResume) Net.roomCode = null;
        setOnlineActionButtonsDisabled(false);
        setNetBadge(t("🔴 Error", "🔴 లోపం"));
        el("netErr").textContent = t(
          "Could not join room. Please retry.",
          "రూమ్‌లో జాయిన్ కాలేకపోయాం. మళ్ళీ ప్రయత్నించండి."
        );
        return;
      }

      // Wait briefly for host to acknowledge our joinRef in slots
      clearTimeout(Net.connectTimeoutTimer);
      Net.connectTimeoutTimer = window.setTimeout(() => {
        if (gen !== Net.sessionGen || Net.connected || Net.userLeftExplicitly) return;
        Net.connecting = false;
        setOnlineActionButtonsDisabled(false);
        el("netErr").textContent = t(
          `Waiting for host in room ${code}...`,
          `రూమ్ ${code} Host కోసం వేచి ఉంది...`
        );
        setNetBadge(t("🟡 Waiting...", "🟡 వేచి ఉంది..."));
      }, 8000);

      Net.roomUnsub = onSnapshot(
        roomRef,
        (snap) => {
          if (gen !== Net.sessionGen || Net.userLeftExplicitly) return;
          if (!snap.exists()) {
            handleGuestReceived({ type: "HOST_CLOSED" });
            return;
          }
          const data = snap.data() as Record<string, any>;
          if (data.status === "closed") {
            handleGuestReceived({ type: "HOST_CLOSED" });
            return;
          }

          const slots = (data.slots || {}) as Partial<Record<SeatId, LobbySlot>>;
          const mySlot = SEAT_ORDER.map((sid) => slots[sid]).find(
            (s): s is LobbySlot => Boolean(s && !s.isHost && s.playerToken === Net.myToken)
          );
          const seq = Number(data.seq) || 0;
          const ev = data.lastEvent as Record<string, any> | null;

          if (!Net.connected) {
            if (!mySlot) return;
            Net.mySeatId = mySlot.seatId;
            Net.lastSeenSeq = seq;
            handleGuestReceived({
              type: "WELCOME",
              seatId: mySlot.seatId,
              roomCode: code,
              slots,
              state: data.state || null,
            });
            return;
          }

          // Update roster
          handleGuestReceived({ type: "LOBBY_SYNC", slots });

          if (seq <= Net.lastSeenSeq) return;
          Net.lastSeenSeq = seq;

          if (ev && ev.type && isValidGameState(data.state)) {
            if (ev.type === "START_MATCH" || ev.type === "STATE_SYNC") {
              handleGuestReceived({ type: ev.type, state: data.state });
            } else if (ev.type === "NET_THROW") {
              handleGuestReceived({
                type: "NET_THROW",
                shells: Array.isArray(ev.shells) ? ev.shells : [1, 0, 1, 0],
                nextState: data.state,
              });
            } else if (ev.type === "NET_RELEASE") {
              handleGuestReceived({ type: "NET_RELEASE", nextState: data.state });
            } else if (ev.type === "NET_MOVE") {
              handleGuestReceived({
                type: "NET_MOVE",
                coinId: String(ev.coinId || ""),
                nextState: data.state,
              });
            }
          }
        },
        (err) => {
          try {
            handleFirestoreError(err, OperationType.GET, `rooms/${code}`);
          } catch {}
          if (gen === Net.sessionGen && !Net.userLeftExplicitly) {
            handleNetworkLost(t("Connection lost — rejoining...", "కనెక్షన్ కట్ — మళ్ళీ జాయిన్..."));
          }
        }
      );
    };

    void joinFlow();
  }

  function applyAuthoritativeGuestState(nextState: GameState): void {
    state = nextState;
    saveOnlineSession();
    renderGame();
  }

  function handleGuestReceived(msg: any): void {
    if (!msg || !msg.type) return;

    if (msg.type === "ERR") {
      el("netErr").textContent = String(msg.message || "Error");
      return;
    }

    if (msg.type === "HOST_CLOSED") {
      Sound.netLeave();
      Net.userLeftExplicitly = true;
      Net.sessionGen += 1;
      stopNetTimers();
      stopFirestoreListeners();
      Net.connected = false;
      Net.connecting = false;
      Net.roomCode = null;
      Net.mySeatId = null;
      Net.lobbySlots = {};
      clearOnlineSession();
      setOnlineActionButtonsDisabled(false);
      setNetBadge(t("🔴 Host Left", "🔴 Host వెళ్లారు"));
      updateLiveNetBar("err", t("🔴 Host closed the room", "🔴 Host రూమ్ మూసివేశారు"), false);
      el("netErr").textContent = t("Host closed the room.", "Host రూమ్ మూసివేశారు.");
      renderOnlineLobby();
      return;
    }

    if (msg.type === "WELCOME") {
      clearTimeout(Net.connectTimeoutTimer);
      Net.connectTimeoutTimer = undefined;
      Net.connecting = false;
      setOnlineActionButtonsDisabled(false);
      Net.mySeatId = msg.seatId;
      Net.roomCode = msg.roomCode;
      Net.lobbySlots = msg.slots || {};
      Net.connected = true;
      Net.reconnectAttempts = 0;
      el("netErr").textContent = "";
      setNetBadge(t("🟢 Connected", "🟢 కనెక్ట్ అయింది"));
      Sound.netJoin();
      saveOnlineSession();
      renderOnlineLobby();
      const seatLabel =
        Net.mySeatId && SEATS[Net.mySeatId]
          ? t(SEATS[Net.mySeatId].en, SEATS[Net.mySeatId].te)
          : "";
      updateLiveNetBar("ok", `🟢 ${Net.roomCode} (${seatLabel})`, false);
      if (msg.state && isValidGameState(msg.state)) {
        handleGuestReceived({ type: "STATE_SYNC", state: msg.state });
      }
      return;
    }

    if (msg.type === "PEER_JOINED" || msg.type === "PEER_REJOINED") {
      if (msg.seatId !== Net.mySeatId) Sound.netJoin();
      return;
    }

    if (msg.type === "PEER_LEFT" || msg.type === "PEER_DISCONNECTED") {
      Sound.netLeave();
      return;
    }

    if (msg.type === "LOBBY_SYNC") {
      Net.lobbySlots = msg.slots || {};
      saveOnlineSession();
      renderOnlineLobby();
      if (state && state.mode === "online") renderGame();
      return;
    }

    if (msg.type === "START_MATCH" || msg.type === "STATE_SYNC") {
      if (!isValidGameState(msg.state)) return;
      const next = msg.state;
      stopAllTimers();
      selectedCoinId = null;
      celebratedWinnerKey = null;
      Confetti.clear();
      el("modalWinner").classList.remove("open");
      el("netErr").textContent = "";
      state = next;
      saveOnlineSession();
      buildMugguGrid();
      showScreen("game");
      el("cowrieArena").className = `cowrie-arena ${SURFACES[validSurface(next.surface)].css}`;
      ensureCowrieNodes(next.lastThrow?.shells || [1, 0, 1, 0]);
      if (msg.type === "START_MATCH") Sound.release();
      updateLiveNetBar("ok", `🟢 ${t("Synced", "సింక్ అయింది")} • ${Net.roomCode}`, false);
      renderOnlineLobby();
      renderGame();
      return;
    }

    if (msg.type === "NET_THROW") {
      if (!isValidGameState(msg.nextState)) return;
      if (!state) {
        applyAuthoritativeGuestState(msg.nextState);
        return;
      }
      stopAllTimers(true);
      isAnimating = true;
      renderGame();
      runCowriePhysicsThrow(
        state.surface,
        () => {
          isAnimating = false;
          state = msg.nextState as GameState;
          if (state.lastThrow?.busted) Sound.miss();
          else if (state.lastThrow?.special) Sound.specialRoll(state.lastThrow.steps);
          else if (state.phase === "await_throw") Sound.turnSwitch();
          saveOnlineSession();
          const legal = getLegalActions();
          if (
            state.phase === "await_move" &&
            legal.canRelease === 0 &&
            legal.moves.length === 1 &&
            curPlayer().id === Net.mySeatId
          ) {
            selectedCoinId = legal.moves[0].coinId;
          }
          renderGame();
        },
        Array.isArray(msg.shells) ? msg.shells : null
      );
      return;
    }

    if (msg.type === "NET_RELEASE") {
      if (!isValidGameState(msg.nextState)) return;
      stopAllTimers(true);
      const started = state
        ? playReleaseAnimation(() => applyAuthoritativeGuestState(msg.nextState))
        : false;
      if (!started) applyAuthoritativeGuestState(msg.nextState);
      return;
    }

    if (msg.type === "NET_MOVE") {
      if (!isValidGameState(msg.nextState)) return;
      stopAllTimers(true);
      const finalizeGuestMove = () => {
        if (msg.nextState.phase === "ended") recordMatchToLeaderboard(msg.nextState);
        applyAuthoritativeGuestState(msg.nextState);
      };
      const started = state
        ? playMoveAnimation(String(msg.coinId), finalizeGuestMove, { skipLeaderboard: true })
        : false;
      if (!started) finalizeGuestMove();
    }
  }

  function startOnlineMatchAsHost(): void {
    el("netErr").textContent = "";
    const sizeRaw = Number(el<HTMLSelectElement>("netBoardSize").value);
    const size: BoardSize = sizeRaw === 7 ? 7 : 5;
    const fillBots = el<HTMLInputElement>("netFillBots").checked;
    const draft: Partial<Record<SeatId, SetupDraftEntry>> = {};
    SEAT_ORDER.forEach((sid) => {
      const slot = Net.lobbySlots[sid];
      if (slot) {
        draft[sid] = { name: slot.name, token: slot.token, mode: "human" };
      } else if (fillBots) {
        draft[sid] = {
          name: `Bot ${SEATS[sid].en}`,
          token: TOKEN_KEYS[SEAT_ORDER.indexOf(sid)] || "chinta",
          mode: "bot",
        };
      } else {
        draft[sid] = { name: SEATS[sid].en, token: "chinta", mode: "off" };
      }
    });

    const activeN = SEAT_ORDER.filter((s) => draft[s] && draft[s]!.mode !== "off").length;
    if (activeN < 2) {
      el("netErr").textContent = t(
        "Need 2+ players (or fill with Bots).",
        "కనీసం 2 ఆటగాళ్లు కావాలి (లేదా బాట్స్ ఎంచుకోండి)."
      );
      return;
    }

    stopAllTimers();
    selectedCoinId = null;
    celebratedWinnerKey = null;
    Confetti.clear();
    el("modalWinner").classList.remove("open");
    state = createMatchState(draft, size, "online");
    saveOnlineSession();
    buildMugguGrid();
    showScreen("game");
    el("cowrieArena").className = `cowrie-arena ${SURFACES[validSurface(state.surface)].css}`;
    ensureCowrieNodes([1, 0, 1, 0]);
    Sound.release();
    renderGame();
    hostBroadcast({ type: "START_MATCH", state });
    updateLiveNetBar("ok", `🟢 ${Net.roomCode} • ${t("Live", "లైవ్")}`, false);
    scheduleBot();
  }

  function hostRunOnlineThrow(): void {
    if (!state) return;
    const shells = secureShells();
    const simCopy = JSON.parse(JSON.stringify(state)) as GameState;
    const prevState = state;
    state = simCopy;
    applyThrow(shells, false);
    const nextState = state;
    state = prevState;

    hostBroadcast({ type: "NET_THROW", shells, nextState });

    isAnimating = true;
    renderGame();
    runCowriePhysicsThrow(
      state.surface,
      () => {
        isAnimating = false;
        state = nextState;
        if (state.lastThrow?.busted) Sound.miss();
        else if (state.lastThrow?.special) Sound.specialRoll(state.lastThrow.steps);
        else if (state.phase === "await_throw") Sound.turnSwitch();
        saveOnlineSession();
        const legal = getLegalActions();
        if (
          state.phase === "await_move" &&
          legal.canRelease === 0 &&
          legal.moves.length === 1 &&
          curPlayer().id === Net.mySeatId
        ) {
          selectedCoinId = legal.moves[0].coinId;
        }
        renderGame();
        scheduleBot();
      },
      shells
    );
  }

  function hostRunOnlineRelease(): void {
    if (!state) return;
    const simCopy = JSON.parse(JSON.stringify(state)) as GameState;
    const prev = state;
    state = simCopy;
    const p = curPlayer();
    const routes = curRoutes();
    const legal = getLegalActions();
    if (legal.canRelease <= 0) {
      state = prev;
      return;
    }
    const homeCoins = p.coins.filter((c) => c.status === "home");
    const count = Math.min(legal.canRelease, homeCoins.length);
    for (let i = 0; i < count; i++) {
      homeCoins[i].status = "active";
      homeCoins[i].routeIndex = 0;
    }
    const sp = routes[p.boardSlot][0];
    const hits = resolveCuts(p, `${sp[0]},${sp[1]}`);
    logMsg(`✨ ${p.name}: ${count} ${t("entered", "దిగాయి")}`);
    if (hits.length) logMsg(`⚔️ ${t("Cut!", "కట్!")} ${p.name} → ${hits.join(", ")}`);
    if (state.lastThrow?.extraTurn || hits.length > 0) state.phase = "await_throw";
    else advanceTurn();
    const nextState = state;
    state = prev;

    hostBroadcast({ type: "NET_RELEASE", nextState });
    const started = playReleaseAnimation(() => {
      state = nextState;
      saveOnlineSession();
      renderGame();
      scheduleBot();
    });
    if (!started) {
      state = nextState;
      saveOnlineSession();
      renderGame();
      scheduleBot();
    }
  }

  function hostRunOnlineMove(coinId: string): void {
    if (!state) return;
    const simCopy = JSON.parse(JSON.stringify(state)) as GameState;
    const prev = state;
    state = simCopy;
    const p = curPlayer();
    const legal = getLegalActions();
    const move = legal.moves.find((m) => m.coinId === coinId);
    const coin = p.coins.find((c) => c.id === coinId);
    if (!move || !coin) {
      state = prev;
      return;
    }
    coin.routeIndex = move.destIdx;
    if (move.wouldFinish) {
      coin.status = "finished";
      logMsg(`🌟 ${p.name} #${coin.num} ${t("finished!", "భండారం చేరింది!")}`);
      if (p.coins.every((c) => c.status === "finished")) {
        state.winnerId = p.id;
        state.phase = "ended";
        logMsg(`🏆 ${p.name} ${t("wins!", "గెలిచారు!")}`);
        recordMatchToLeaderboard(state);
      }
    } else {
      logMsg(`➜ ${p.name} #${coin.num}: +${move.seq.length}`);
    }
    const hits = move.wouldFinish ? [] : resolveCuts(p, move.destKey);
    if (hits.length) logMsg(`⚔️ ${t("Cut!", "కట్!")} ${p.name} → ${hits.join(", ")}`);
    if (state.phase !== "ended") {
      if (state.lastThrow?.extraTurn || hits.length > 0) state.phase = "await_throw";
      else advanceTurn();
    }
    const nextState = state;
    state = prev;

    hostBroadcast({ type: "NET_MOVE", coinId, nextState });
    const started = playMoveAnimation(
      coinId,
      () => {
        state = nextState;
        saveOnlineSession();
        renderGame();
        scheduleBot();
      },
      { skipLeaderboard: true }
    );
    if (!started) {
      state = nextState;
      saveOnlineSession();
      renderGame();
      scheduleBot();
    }
  }

  function renderOnlineLobby(): void {
    const empty = el("lobbyEmpty");
    const active = el("lobbyActive");
    if (!Net.roomCode) {
      empty.style.display = "block";
      active.style.display = "none";
      return;
    }
    empty.style.display = "none";
    active.style.display = "block";
    el("lobbyRoomCode").textContent = Net.roomCode;
    el("lobbyHostOpts").style.display = Net.isHost ? "block" : "none";

    const slots = (Object.values(Net.lobbySlots) as LobbySlot[]).filter(Boolean);
    el("lobbyRoster").innerHTML = slots
      .map(
        (s) => `
      <div class="rule-toggle" style="margin-bottom:6px;">
        <div style="display:flex;align-items:center;gap:8px;">
          <span class="dot" style="background:${SEATS[s.seatId].color}"></span>
          <div>
            <strong>${esc(s.name)} (${t(SEATS[s.seatId].en, SEATS[s.seatId].te)})</strong>
            <div style="font-size:0.75rem;color:var(--chalk-soft);">
              ${t(TOKENS[validToken(s.token)].en, TOKENS[validToken(s.token)].te)} • ${
          s.connected ? t("🟢 Online", "🟢 ఆన్‌లైన్") : t("🟡 Reconnecting", "🟡 రీకనెక్ట్")
        } ${s.isHost ? "• Host" : ""}
            </div>
          </div>
        </div>
        <span style="font-size:0.78rem;color:var(--gold);">${s.seatId === Net.mySeatId ? t("You", "మీరు") : ""}</span>
      </div>
    `
      )
      .join("");

    const canStart = Net.isHost && (slots.length >= 2 || el<HTMLInputElement>("netFillBots").checked);
    el("btnStartOnlineMatch").style.display = Net.isHost ? "inline-flex" : "none";
    el<HTMLButtonElement>("btnStartOnlineMatch").disabled = !canStart;
  }

  /* =========================================================
     8. SAVED GAME RESUME / AUTO-REJOIN
     ========================================================= */
  function refreshResumeStrip(): void {
    const strip = el("resumeStrip");
    const savedOnline = safeReadSessionJSON<SavedOnlineSession>(ONLINE_SAVE_KEY);
    const savedLocal = safeReadJSON<GameState>(LOCAL_SAVE_KEY);

    if (savedOnline && savedOnline.roomCode && !Net.roomCode) {
      strip.classList.add("show");
      el("resumeTitle").textContent = t(
        `🌐 Saved room: ${savedOnline.roomCode}`,
        `🌐 సేవ్ రూమ్: ${savedOnline.roomCode}`
      );
      el("resumeDesc").textContent =
        savedOnline.state && isValidGameState(savedOnline.state)
          ? `${savedOnline.isHost ? "Host" : "Guest"} • #${savedOnline.state.turnNumber}`
          : `${savedOnline.roomCode} (${savedOnline.isHost ? "Host" : "Guest"})`;
      strip.dataset.resumeKind = "online";
      return;
    }

    if (savedLocal && isValidGameState(savedLocal) && savedLocal.phase !== "ended" && !state) {
      strip.classList.add("show");
      el("resumeTitle").textContent = t("💾 Saved match", "💾 సేవ్ చేసిన ఆట");
      el("resumeDesc").textContent = `${t(
        MODES[savedLocal.size].labelEn,
        MODES[savedLocal.size].labelTe
      )} • #${savedLocal.turnNumber}`;
      strip.dataset.resumeKind = "local";
      return;
    }

    strip.classList.remove("show");
  }

  function resumeSavedOnlineSession(saved: SavedOnlineSession): void {
    if (!saved || !saved.roomCode) return;
    stopAllTimers();
    selectedCoinId = null;
    el("modalWinner").classList.remove("open");

    el<HTMLInputElement>("netPlayerName").value = saved.name || "Player";
    const tok = validToken(saved.token);
    el<HTMLSelectElement>("netPlayerToken").value = tok;
    el("netTokenPreview").innerHTML = TOKENS[tok].svg();

    Net.roomCode = saved.roomCode;
    Net.isHost = Boolean(saved.isHost);
    Net.lobbySlots = saved.lobbySlots || {};
    Net.mySeatId = saved.mySeatId;

    if (saved.state && isValidGameState(saved.state)) {
      state = saved.state;
      buildMugguGrid();
      showScreen("game");
      el("cowrieArena").className = `cowrie-arena ${SURFACES[validSurface(state.surface)].css}`;
      ensureCowrieNodes(state.lastThrow?.shells || [1, 0, 1, 0]);
      renderGame();
    } else {
      showScreen("online");
      renderOnlineLobby();
    }

    if (saved.isHost) openHostPeer(saved.roomCode, true);
    else connectGuestPeer(saved.roomCode, true);
    el("resumeStrip").classList.remove("show");
  }

  /* =========================================================
     9. UI & CONTROLLER ACTIONS
     ========================================================= */
  function canLocalHumanAct(): boolean {
    if (isAnimating || !state || state.phase === "ended") return false;
    const p = curPlayer();
    if (state.mode === "online") {
      if (!Net.isHost && !Net.connected) return false;
      return p.mode === "human" && p.id === Net.mySeatId;
    }
    return p.mode === "human";
  }

  function scheduleBot(): void {
    clearTimeout(botTimer);
    if (!state || isAnimating || state.phase === "ended") return;
    if (!el("screen-game").classList.contains("active")) return;
    if (state.mode === "online" && !Net.isHost) return;
    const p = curPlayer();
    if (p.mode !== "bot") return;

    if (state.phase === "await_throw") {
      botTimer = window.setTimeout(() => {
        if (isAnimating || !state) return;
        if (state.mode === "online") hostRunOnlineThrow();
        else triggerLocalPhysicsThrow();
      }, 480);
    } else if (state.phase === "await_move") {
      botTimer = window.setTimeout(() => {
        if (isAnimating || !state) return;
        const act = chooseBotAction();
        if (!act) return;
        if (state.mode === "online") {
          if (act.kind === "release") hostRunOnlineRelease();
          else hostRunOnlineMove(act.coinId);
        } else {
          if (act.kind === "release") playReleaseAnimation(() => scheduleBot());
          else playMoveAnimation(act.coinId, () => scheduleBot());
        }
      }, 450);
    }
  }

  function triggerLocalPhysicsThrow(): void {
    if (isAnimating || !state || state.phase !== "await_throw") return;
    const shells = secureShells();
    isAnimating = true;
    renderGame();
    runCowriePhysicsThrow(
      state.surface,
      (settled) => {
        isAnimating = false;
        if (!state) return;
        applyThrow(settled, true);
        persistActiveGame();
        const legal = getLegalActions();
        if (
          state.phase === "await_move" &&
          legal.canRelease === 0 &&
          legal.moves.length === 1 &&
          curPlayer().mode === "human"
        ) {
          selectedCoinId = legal.moves[0].coinId;
        }
        renderGame();
        scheduleBot();
      },
      shells
    );
  }

  function showScreen(name: "home" | "setup" | "online" | "game"): void {
    document.querySelectorAll(".screen").forEach((s) => s.classList.remove("active"));
    el(`screen-${name}`).classList.add("active");
    const inGame = name === "game";
    el("btnRestart").style.display = state && (state.mode === "local" || Net.isHost) ? "inline-flex" : "none";
    el("btnNavBoard").style.display = state && !inGame ? "inline-flex" : "none";
    if (name === "home") refreshResumeStrip();
  }

  function goHome(): void {
    clearTimeout(botTimer);
    if (isAnimating && state?.mode === "local") {
      stopAllTimers(true);
    }
    Confetti.clear();
    el("modalWinner").classList.remove("open");
    showScreen("home");
  }

  function renderSetupRows(): void {
    const wrap = el("playerSetupRows");
    wrap.innerHTML = "";
    SEAT_ORDER.forEach((sid) => {
      const meta = SEATS[sid];
      const d = setupDraft[sid];
      const row = document.createElement("div");
      row.className = "player-setup-row";
      row.innerHTML = `
        <div class="p-color-tag">
          <span class="dot" style="background:${meta.color}"></span>
          <span>${t(meta.en, meta.te)}</span>
        </div>
        <input type="text" class="setup-name" value="${esc(d.name)}" maxlength="16" data-p-name="${sid}" ${d.mode === "off" ? "disabled" : ""} aria-label="${meta.en} player name" />
        <div class="setup-token-preview" style="border-color:${meta.color};opacity:${d.mode === "off" ? 0.35 : 1};">
          ${TOKENS[validToken(d.token)].svg()}
        </div>
        <select class="setup-token" data-p-token="${sid}" ${d.mode === "off" ? "disabled" : ""} aria-label="${meta.en} token choice">
          ${TOKEN_KEYS.map((tk) => `<option value="${tk}" ${d.token === tk ? "selected" : ""}>${t(TOKENS[tk].en, TOKENS[tk].te)}</option>`).join("")}
        </select>
        <select class="setup-mode" data-p-mode="${sid}" aria-label="${meta.en} mode">
          <option value="human" ${d.mode === "human" ? "selected" : ""}>${t("👤 Human", "👤 ప్లేయర్")}</option>
          <option value="bot"   ${d.mode === "bot" ? "selected" : ""}>${t("🤖 Bot", "🤖 బాట్")}</option>
          <option value="off"   ${d.mode === "off" ? "selected" : ""}>${t("Off", "ఆఫ్")}</option>
        </select>
      `;
      wrap.appendChild(row);
    });

    const activeCount = SEAT_ORDER.filter((s) => setupDraft[s].mode !== "off").length;
    el("oppNote").style.display = activeCount === 2 ? "block" : "none";

    wrap.querySelectorAll<HTMLInputElement>("[data-p-name]").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const target = e.target as HTMLInputElement;
        const sid = target.dataset.pName as SeatId;
        if (sid && setupDraft[sid]) setupDraft[sid].name = target.value;
      });
    });
    wrap.querySelectorAll<HTMLSelectElement>("[data-p-token]").forEach((sel) => {
      sel.addEventListener("change", (e) => {
        const target = e.target as HTMLSelectElement;
        const sid = target.dataset.pToken as SeatId;
        if (sid && setupDraft[sid]) setupDraft[sid].token = validToken(target.value);
        renderSetupRows();
      });
    });
    wrap.querySelectorAll<HTMLSelectElement>("[data-p-mode]").forEach((sel) => {
      sel.addEventListener("change", (e) => {
        const target = e.target as HTMLSelectElement;
        const sid = target.dataset.pMode as SeatId;
        if (sid && setupDraft[sid]) setupDraft[sid].mode = target.value as PlayerMode;
        renderSetupRows();
      });
    });
  }

  function mugguCrossSVG(): string {
    return `
      <svg class="chalk-art" viewBox="0 0 60 60" aria-hidden="true">
        <line x1="6" y1="6" x2="54" y2="54" stroke="#fbf7ec" stroke-width="2.6" stroke-linecap="round"/>
        <line x1="54" y1="6" x2="6" y2="54" stroke="#fbf7ec" stroke-width="2.6" stroke-linecap="round"/>
        <path d="M30 8 Q38 18 52 30 Q38 42 30 52 Q22 42 8 30 Q22 18 30 8 Z" fill="none" stroke="rgba(251,247,236,0.62)" stroke-width="1.4"/>
        <circle cx="30" cy="11" r="2.2" fill="#fbf7ec"/>
        <circle cx="30" cy="49" r="2.2" fill="#fbf7ec"/>
        <circle cx="11" cy="30" r="2.2" fill="#fbf7ec"/>
        <circle cx="49" cy="30" r="2.2" fill="#fbf7ec"/>
      </svg>`;
  }

  function mugguBhandaramSVG(): string {
    return `
      <svg class="chalk-art" viewBox="0 0 60 60" style="opacity:0.95;" aria-hidden="true">
        <polygon points="30,4 37,22 56,30 37,38 30,56 23,38 4,30 23,22" fill="none" stroke="#f5c25b" stroke-width="2.2"/>
        <polygon points="11,11 30,18 49,11 42,30 49,49 30,42 11,49 18,30" fill="none" stroke="#fbf7ec" stroke-width="1.5"/>
        <circle cx="30" cy="30" r="6" fill="#d93829" stroke="#f5c25b" stroke-width="1.6"/>
      </svg>`;
  }

  function buildMugguGrid(): void {
    if (!state) return;
    const cfg = curModeCfg();
    const grid = el("mugguGrid");
    grid.className = `muggu-grid size-${cfg.size}`;
    grid.innerHTML = "";

    for (let r = 0; r < cfg.size; r++) {
      for (let c = 0; c < cfg.size; c++) {
        const key = `${r},${c}`;
        const cell = document.createElement("div");
        cell.className = "cell";
        cell.dataset.coord = key;
        cell.setAttribute("role", "gridcell");

        const slotId = cfg.slotStarts[key];
        if (slotId && state.slotToPlayer[slotId]) {
          cell.classList.add(`start-${state.slotToPlayer[slotId]}`);
        }

        if (key === cfg.centerKey) {
          cell.classList.add("bhandaram");
          cell.innerHTML += mugguBhandaramSVG();
          const lbl = document.createElement("span");
          lbl.className = "bhandaram-label";
          lbl.textContent = t("CENTER", "భండారం");
          cell.appendChild(lbl);
        } else if (cfg.safeX.has(key)) {
          cell.innerHTML += mugguCrossSVG();
        }

        const tokWrap = document.createElement("div");
        tokWrap.className = "cell-tokens";
        cell.appendChild(tokWrap);

        cell.addEventListener("click", () => onCellTap(key));
        grid.appendChild(cell);
      }
    }
  }

  function createTokenEl(
    coin: Coin,
    tokenId: TokenId,
    movable: boolean,
    selected: boolean
  ): HTMLButtonElement {
    const div = document.createElement("button");
    div.type = "button";
    div.dataset.coinId = coin.id;
    div.className = `token owner-${coin.playerId}`;
    if (movable) div.classList.add("selectable");
    if (selected) div.classList.add("selected");
    div.innerHTML = `${TOKENS[validToken(tokenId)].svg()}<span class="token-num">${coin.num}</span>`;
    const ownerName = state?.players[coin.playerId]?.name || SEATS[coin.playerId].en;
    div.setAttribute("aria-label", `${ownerName} coin ${coin.num}`);
    if (!movable) div.tabIndex = -1;
    return div;
  }

  function renderGame(): void {
    if (!state) return;
    const p = curPlayer();
    const cfg = curModeCfg();
    const routes = curRoutes();
    const humanCanAct = canLocalHumanAct();
    const legal: LegalActions =
      !isAnimating && state.phase === "await_move" ? getLegalActions() : { canRelease: 0, moves: [] };

    if (selectedCoinId && !legal.moves.some((m) => m.coinId === selectedCoinId)) {
      selectedCoinId = null;
    }

    const slotLabel = (slot: SeatId): string => {
      const pid = state!.slotToPlayer[slot];
      return pid && state!.players[pid] ? state!.players[pid]!.name : "";
    };
    el("lblTop").textContent = slotLabel("red");
    el("lblLeft").textContent = slotLabel("yellow");
    el("lblBottom").textContent = slotLabel("blue");
    el("lblRight").textContent = slotLabel("green");

    const preview = el("turnTokenIcon");
    preview.style.borderColor = SEATS[p.id].color;
    preview.innerHTML = TOKENS[validToken(p.token)].svg();
    el("turnPlayerTitle").textContent = `${p.name} (${t(SEATS[p.id].en, SEATS[p.id].te)})`;
    el("modeTag").textContent = `${t(cfg.labelEn, cfg.labelTe)} • ${
      state.mode === "online" ? (Net.roomCode || "...") : `${cfg.coinsPerPlayer} ${t("coins", "కాయిన్స్")}`
    }`;

    if (state.mode === "online" && !Net.isHost && !Net.connected) {
      el("turnSubText").textContent = t("Reconnecting...", "రీకనెక్ట్ అవుతోంది...");
    } else if (isAnimating && state.phase === "await_throw") {
      el("turnSubText").textContent = t("Rolling...", "గవ్వలు పడుతున్నాయి...");
    } else if (isAnimating) {
      el("turnSubText").textContent = t("Moving...", "కదులుతోంది...");
    } else if (state.phase === "ended" && state.winnerId && state.players[state.winnerId]) {
      el("turnSubText").textContent = `🏆 ${state.players[state.winnerId]!.name} ${t("wins!", "గెలిచారు!")}`;
    } else if (state.mode === "online" && !humanCanAct && p.mode === "human") {
      el("turnSubText").textContent = `${p.name}...`;
    } else if (state.phase === "await_throw") {
      el("turnSubText").textContent = p.mode === "bot" ? t("Bot rolling...", "బాట్ వేస్తోంది...") : t("Roll cowries", "గవ్వలు వేయండి");
    } else {
      el("turnSubText").textContent =
        p.mode === "bot" ? t("Bot moving...", "బాట్ కదుపుతోంది...") : t("Tap a coin", "కాయిన్ ఎంచుకోండి");
    }

    const sb = el("streakBadge");
    if (state.streakCount === 2) {
      sb.className = "streak-pill danger";
      sb.textContent = t(`⚠️ ${state.streakNum} × 2`, `⚠️ ${state.streakNum} × 2`);
    } else if (state.streakCount === 1) {
      sb.className = "streak-pill";
      sb.textContent = `${state.streakNum} (1/3)`;
    } else {
      sb.className = "streak-pill";
      sb.textContent = `#${state.turnNumber}`;
    }

    if (isAnimating && state.phase === "await_throw") {
      el("rollTitle").textContent = t("Rolling...", "గవ్వలు తిరుగుతున్నాయి...");
      el("rollSub").textContent = t("4 cowries", "4 గవ్వలు");
    } else if (state.lastThrow) {
      const th = state.lastThrow;
      const entryN = cfg.entryMap[th.steps] || 0;
      el("rollTitle").textContent = `${t(th.en, th.te)} (${th.steps})${
        th.busted ? t(" — Skip!", " — మిస్!") : th.extraTurn ? t(" • Extra", " • ఎక్స్‌ట్రా") : ""
      }`;
      el("rollSub").textContent =
        entryN > 0
          ? `${th.openCount} ${t("open", "వెల్లకిలా")} • ${entryN} ${t("entry", "ఎంట్రీ")}`
          : `${th.openCount} ${t("open", "వెల్లకిలా")}`;
    } else {
      el("rollTitle").textContent = t("Ready", "సిద్ధం");
      el("rollSub").textContent = humanCanAct
        ? t("Tap tray or press Space", "ట్యాప్ చేయండి / Space")
        : p.name;
    }

    const isLocalPlayerTurn =
      state.phase !== "ended" &&
      p.mode === "human" &&
      (state.mode !== "online" || p.id === Net.mySeatId);
    const cowrieBox = el("cowrieBox");
    const wasHidden = cowrieBox.style.display === "none";
    cowrieBox.style.display = isLocalPlayerTurn ? "" : "none";
    if (isLocalPlayerTurn && wasHidden) {
      requestAnimationFrame(() => CowrieDust.ensureCanvas(el("cowrieArena")));
    }

    el<HTMLButtonElement>("btnThrow").disabled = !(state.phase === "await_throw" && humanCanAct);
    const relBtn = el("btnRelease");
    if (state.phase === "await_move" && humanCanAct && legal.canRelease > 0) {
      relBtn.style.display = "inline-flex";
      relBtn.textContent = t(`✨ Enter ${legal.canRelease}`, `✨ ${legal.canRelease} దింపు`);
    } else {
      relBtn.style.display = "none";
    }

    document.querySelectorAll<HTMLElement>(".cell").forEach((cell) => {
      cell.classList.remove("legal-dest", "capture-dest", "path-crumb", "step-trail");
      cell.removeAttribute("tabindex");
      cell.setAttribute("role", "gridcell");
      const w = cell.querySelector(".cell-tokens");
      if (w) {
        w.innerHTML = "";
        w.classList.remove("pair", "crowded", "crowded-8", "crowded-many");
      }
    });

    SEAT_ORDER.forEach((slot) => {
      const pocket = el(SEATS[slot].pocketId);
      pocket.innerHTML = "";
      pocket.classList.remove("can-release");
      pocket.removeAttribute("tabindex");
      pocket.removeAttribute("role");
      pocket.removeAttribute("aria-label");
      pocket.style.display = state!.slotToPlayer[slot] ? "flex" : "none";
    });

    const selMove = selectedCoinId ? legal.moves.find((m) => m.coinId === selectedCoinId) : null;

    const buckets: Record<string, Coin[]> = {};
    state.activeOrder.forEach((pid) => {
      const po = state!.players[pid];
      if (!po) return;
      const pocket = el(SEATS[po.boardSlot].pocketId);
      const canRelPocket = pid === p.id && humanCanAct && state!.phase === "await_move" && legal.canRelease > 0;
      po.coins.forEach((coin) => {
        if (coin.status === "home") {
          const elTok = createTokenEl(coin, po.token, false, false);
          if (canRelPocket) {
            elTok.classList.add("selectable");
          }
          pocket.appendChild(elTok);
        } else {
          const idx = coin.status === "finished" ? cfg.finishIndex : (coin.routeIndex ?? 0);
          const pt = routes[po.boardSlot][idx];
          if (!pt) return;
          const key = `${pt[0]},${pt[1]}`;
          if (!buckets[key]) buckets[key] = [];
          buckets[key].push(coin);
        }
      });
      if (canRelPocket) {
        pocket.classList.add("can-release");
        pocket.tabIndex = 0;
        pocket.setAttribute("role", "button");
        pocket.setAttribute(
          "aria-label",
          t(`Enter ${legal.canRelease} coin(s)`, `${legal.canRelease} కాయిన్స్ దింపు`)
        );
      }
    });

    Object.entries(buckets).forEach(([key, coins]) => {
      const cell = document.querySelector(`.cell[data-coord="${key}"]`);
      if (!cell) return;
      const wrap = cell.querySelector(".cell-tokens");
      if (!wrap) return;
      if (coins.length >= 10) wrap.classList.add("crowded-many");
      else if (coins.length >= 5) wrap.classList.add("crowded-8");
      else if (coins.length >= 3) wrap.classList.add("crowded");
      else if (coins.length === 2) wrap.classList.add("pair");

      coins.forEach((coin) => {
        const owner = state!.players[coin.playerId];
        if (!owner) return;
        const movable =
          humanCanAct &&
          state!.phase === "await_move" &&
          coin.playerId === p.id &&
          legal.moves.some((m) => m.coinId === coin.id);
        const tok = createTokenEl(coin, owner.token, movable, coin.id === selectedCoinId);
        if (movable) {
          tok.addEventListener("click", (e) => {
            e.stopPropagation();
            onCoinTap(coin.id);
          });
        }
        wrap.appendChild(tok);
      });
    });

    if (trailCellKey) {
      const tc = document.querySelector(`.cell[data-coord="${trailCellKey}"]`);
      if (tc) tc.classList.add("step-trail");
    }

    if (selMove) {
      for (let i = 0; i < selMove.seq.length - 1; i++) {
        const pt = routes[p.boardSlot][selMove.seq[i]];
        if (!pt) continue;
        const c = document.querySelector(`.cell[data-coord="${pt[0]},${pt[1]}"]`);
        if (c) c.classList.add("path-crumb");
      }
      const dest = document.querySelector<HTMLElement>(`.cell[data-coord="${selMove.destKey}"]`);
      if (dest) {
        dest.classList.add("legal-dest");
        dest.tabIndex = 0;
        dest.setAttribute("role", "button");
        if (selMove.wouldCut) dest.classList.add("capture-dest");
      }
    }

    const sg = el("scoreGrid");
    sg.innerHTML = "";
    state.activeOrder.forEach((pid) => {
      const po = state!.players[pid];
      if (!po) return;
      const homeN = po.coins.filter((c) => c.status === "home").length;
      const finN = po.coins.filter((c) => c.status === "finished").length;
      const netSlot = state!.mode === "online" ? Net.lobbySlots[pid] : null;
      const netDot = netSlot ? (netSlot.connected ? "🟢" : "🟡") : "";

      const tile = document.createElement("div");
      tile.className = `score-tile ${pid === p.id && state!.phase !== "ended" ? "active" : ""}`;
      tile.innerHTML = `
        <div class="score-head">
          <span style="color:${SEATS[pid].color}">${netDot} ${esc(po.name)} ${
        state!.mode === "online" && pid === Net.mySeatId ? t("(You)", "(మీరు)") : ""
      }</span>
          <span>${finN}/${cfg.coinsPerPlayer} ★</span>
        </div>
        <div class="score-meta">
          <span>${t("Home", "ఇంట్లో")}: ${homeN}</span>
          <span>${t("Cuts", "కట్స్")}: ${po.cuts} • ${po.hasCaptured || !state!.captureGate ? "🔓" : "🔒"}</span>
        </div>
      `;
      sg.appendChild(tile);
    });

    el("logBox").innerHTML = state.logs.map((l) => `<div class="log-line">${esc(l)}</div>`).join("");

    if (state.mode === "online" && Net.connected) {
      const offlineTurn =
        Net.isHost &&
        state.phase !== "ended" &&
        p.mode === "human" &&
        p.id !== Net.mySeatId &&
        Boolean(Net.lobbySlots[p.id]) &&
        !Net.lobbySlots[p.id]!.connected;
      el("btnHostBotTakeover").style.display = offlineTurn ? "inline-flex" : "none";
    } else {
      el("btnHostBotTakeover").style.display = "none";
    }

    if (
      !isAnimating &&
      state.phase === "ended" &&
      state.winnerId &&
      state.players[state.winnerId] &&
      el("screen-game").classList.contains("active")
    ) {
      const winP = state.players[state.winnerId]!;
      el("winTitle").textContent = `🏆 ${winP.name} ${t("wins!", "గెలిచారు!")}`;
      el("winSub").textContent = `${t(cfg.labelEn, cfg.labelTe)} • ${state.turnNumber} ${t(
        "turns",
        "టర్న్లు"
      )} • ${winP.cuts} ${t("cuts", "కట్స్")}`;
      el("btnWinRestart").style.display = state.mode === "local" || Net.isHost ? "inline-flex" : "none";
      el("modalWinner").classList.add("open");
      const winKey = `${state.mode}:${state.winnerId}:${state.turnNumber}:${Net.roomCode || ""}`;
      if (celebratedWinnerKey !== winKey) {
        celebratedWinnerKey = winKey;
        Confetti.burst();
      }
    }
  }

  /* =========================================================
     10. INTERACTIONS & EVENTS
     ========================================================= */
  function onCoinTap(coinId: string): void {
    if (!state || !canLocalHumanAct() || state.phase !== "await_move") return;
    if (selectedCoinId === coinId) {
      if (state.mode === "online") {
        if (Net.isHost) hostRunOnlineMove(coinId);
        else guestSend({ type: "REQ_MOVE", coinId }, true);
      } else {
        playMoveAnimation(coinId, () => scheduleBot());
      }
    } else {
      selectedCoinId = coinId;
      Sound.click();
      renderGame();
    }
  }

  function onCellTap(key: string): void {
    if (!state || !canLocalHumanAct() || state.phase !== "await_move" || !selectedCoinId) return;
    const legal = getLegalActions();
    if (legal.moves.some((m) => m.coinId === selectedCoinId && m.destKey === key)) {
      if (state.mode === "online") {
        if (Net.isHost) hostRunOnlineMove(selectedCoinId);
        else guestSend({ type: "REQ_MOVE", coinId: selectedCoinId }, true);
      } else {
        playMoveAnimation(selectedCoinId, () => scheduleBot());
      }
    }
  }

  function onThrow(): void {
    if (!state || !canLocalHumanAct() || state.phase !== "await_throw") return;
    if (state.mode === "online") {
      if (Net.isHost) hostRunOnlineThrow();
      else guestSend({ type: "REQ_THROW" }, true);
    } else {
      triggerLocalPhysicsThrow();
    }
  }

  function onRelease(): void {
    if (!state || !canLocalHumanAct() || state.phase !== "await_move") return;
    if (state.mode === "online") {
      if (Net.isHost) hostRunOnlineRelease();
      else guestSend({ type: "REQ_RELEASE" }, true);
    } else {
      playReleaseAnimation(() => scheduleBot());
    }
  }

  function startNewMatch(): void {
    const active = SEAT_ORDER.filter((sid) => setupDraft[sid].mode !== "off").length;
    if (active < 2) {
      el("setupErr").textContent = t("Select at least 2 players.", "కనీసం ఇద్దరిని ఎంచుకోండి.");
      return;
    }
    el("setupErr").textContent = "";
    if (Net.roomCode) {
      leaveOnlineRoomCleanly();
    }
    stopAllTimers();
    selectedCoinId = null;
    celebratedWinnerKey = null;
    Confetti.clear();
    el("modalWinner").classList.remove("open");
    state = createMatchState(setupDraft, chosenSize, "local");
    persistActiveGame();
    buildMugguGrid();
    showScreen("game");
    el("cowrieArena").className = `cowrie-arena ${SURFACES[validSurface(state.surface)].css}`;
    ensureCowrieNodes([1, 0, 1, 0]);
    Sound.release();
    renderGame();
    scheduleBot();
  }

  function launchQuick2P(): void {
    setupDraft.red.mode = "human";
    setupDraft.blue.mode = "human";
    setupDraft.yellow.mode = "off";
    setupDraft.green.mode = "off";
    renderSetupRows();
    startNewMatch();
  }

  function launchQuickSolo(): void {
    setupDraft.red.mode = "human";
    setupDraft.yellow.mode = "bot";
    setupDraft.blue.mode = "bot";
    setupDraft.green.mode = "bot";
    renderSetupRows();
    startNewMatch();
  }

  /* Two-click inline confirmation helper (avoids blocked window.confirm in iframes) */
  function createTwoStepConfirm(
    buttonId: string,
    getConfirmText: () => string,
    getDefaultText: () => string,
    onConfirmed: () => void,
    shouldConfirm: () => boolean = () => true
  ): { refresh: () => void } {
    const btn = el(buttonId);
    let armed = false;
    let resetTimer: number | undefined;

    function disarm(): void {
      armed = false;
      clearTimeout(resetTimer);
      btn.textContent = getDefaultText();
    }

    btn.addEventListener("click", () => {
      if (!shouldConfirm()) {
        onConfirmed();
        return;
      }
      if (!armed) {
        armed = true;
        btn.textContent = getConfirmText();
        clearTimeout(resetTimer);
        resetTimer = window.setTimeout(disarm, 3500);
      } else {
        disarm();
        onConfirmed();
      }
    });

    return {
      refresh(): void {
        btn.textContent = armed ? getConfirmText() : getDefaultText();
      },
    };
  }

  /* Browser Online/Offline & Resize Listeners */
  window.addEventListener("offline", () => {
    if (Net.roomCode && !Net.userLeftExplicitly) {
      handleNetworkLost(t("Offline — game saved", "ఆఫ్‌లైన్ — ఆట సేవ్‌లో ఉంది"));
    }
  });

  window.addEventListener("online", () => {
    if (Net.roomCode && !Net.userLeftExplicitly && isAutoRejoinEnabled()) {
      Net.reconnectAttempts = 0;
      attemptReconnectNow();
    }
  });

  window.addEventListener("resize", () => {
    if (!isAnimating && el("screen-game").classList.contains("active")) {
      ensureCowrieNodes(state?.lastThrow?.shells || [1, 0, 1, 0]);
    }
  });

  el<HTMLInputElement>("optAutoRejoin").addEventListener("change", (e) => {
    syncAutoRejoinCheckboxes((e.target as HTMLInputElement).checked);
  });
  el<HTMLInputElement>("netAutoRejoinOpt").addEventListener("change", (e) => {
    syncAutoRejoinCheckboxes((e.target as HTMLInputElement).checked);
  });

  el("btnManualReconnect").addEventListener("click", () => {
    Net.reconnectAttempts = 0;
    attemptReconnectNow();
  });

  el("btnHostBotTakeover").addEventListener("click", () => {
    if (!Net.isHost || !state || state.mode !== "online" || isAnimating || state.phase === "ended") {
      return;
    }
    const p = curPlayer();
    if (p.mode !== "human" || p.id === Net.mySeatId) return;
    if (state.phase === "await_throw") {
      hostRunOnlineThrow();
    } else if (state.phase === "await_move") {
      const act = chooseBotAction();
      if (!act) return;
      if (act.kind === "release") hostRunOnlineRelease();
      else hostRunOnlineMove(act.coinId);
    }
  });

  el("btnResumeSaved").addEventListener("click", () => {
    const kind = el("resumeStrip").dataset.resumeKind;
    if (kind === "online") {
      const savedOnline = safeReadSessionJSON<SavedOnlineSession>(ONLINE_SAVE_KEY);
      if (savedOnline) resumeSavedOnlineSession(savedOnline);
    } else if (kind === "local") {
      const savedLocal = safeReadJSON<GameState>(LOCAL_SAVE_KEY);
      if (savedLocal && isValidGameState(savedLocal)) {
        stopAllTimers();
        selectedCoinId = null;
        state = savedLocal;
        chosenSize = savedLocal.size;
        syncModeButtons();
        buildMugguGrid();
        showScreen("game");
        el("cowrieArena").className = `cowrie-arena ${SURFACES[validSurface(state.surface)].css}`;
        ensureCowrieNodes(state.lastThrow?.shells || [1, 0, 1, 0]);
        el("resumeStrip").classList.remove("show");
        renderGame();
        scheduleBot();
      } else {
        safeWriteJSON(LOCAL_SAVE_KEY, null);
        refreshResumeStrip();
      }
    }
  });

  el("btnDiscardSaved").addEventListener("click", () => {
    const kind = el("resumeStrip").dataset.resumeKind;
    if (kind === "online") clearOnlineSession();
    else safeWriteJSON(LOCAL_SAVE_KEY, null);
    refreshResumeStrip();
  });

  /* Theme Toggle */
  el("btnTheme").addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme");
    applyTheme(cur === "dark" ? "mud" : "dark");
  });

  /* Home & Navigation Bindings */
  el("btnNavHome").addEventListener("click", goHome);
  el("brandHomeClick").addEventListener("click", goHome);
  el("btnSetupToHome").addEventListener("click", goHome);
  el("btnOnlineToHome").addEventListener("click", goHome);
  el("btnBoardToHome").addEventListener("click", goHome);
  el("btnWinHome").addEventListener("click", goHome);

  el("homeQuick2P").addEventListener("click", launchQuick2P);
  el("homeQuickSolo").addEventListener("click", launchQuickSolo);
  el("homeGoSetup").addEventListener("click", () => {
    renderSetupRows();
    showScreen("setup");
  });
  el("homeGoOnline").addEventListener("click", () => showScreen("online"));

  el("modeBtn5").addEventListener("click", () => {
    chosenSize = 5;
    syncModeButtons();
  });

  el("modeBtn7").addEventListener("click", () => {
    chosenSize = 7;
    syncModeButtons();
  });

  el("btnStartMatch").addEventListener("click", startNewMatch);
  el("btnQuick2P").addEventListener("click", launchQuick2P);
  el("btnQuickSolo").addEventListener("click", launchQuickSolo);

  el("btnNavSetup").addEventListener("click", () => {
    clearTimeout(botTimer);
    renderSetupRows();
    showScreen("setup");
  });

  el("btnNavOnline").addEventListener("click", () => showScreen("online"));

  el("btnNavBoard").addEventListener("click", () => {
    if (!state) return;
    showScreen("game");
    renderGame();
    scheduleBot();
  });

  const restartConfirm = createTwoStepConfirm(
    "btnRestart",
    () => t("✓ Confirm?", "✓ నిర్ధారించు?"),
    () => tr("navRestart"),
    () => {
      if (state && state.mode === "online" && Net.isHost) startOnlineMatchAsHost();
      else startNewMatch();
    },
    () => Boolean(state && state.phase !== "ended" && state.turnNumber > 1)
  );

  el("btnWinRestart").addEventListener("click", () => {
    if (state && state.mode === "online" && Net.isHost) startOnlineMatchAsHost();
    else startNewMatch();
  });

  el("btnWinLb").addEventListener("click", () => {
    Confetti.clear();
    el("modalWinner").classList.remove("open");
    renderLeaderboard();
    el("modalLeaderboard").classList.add("open");
  });

  el("btnThrow").addEventListener("click", onThrow);
  el("cowrieArena").addEventListener("click", onThrow);
  el("btnRelease").addEventListener("click", onRelease);

  SEAT_ORDER.forEach((slot) => {
    el(SEATS[slot].pocketId).addEventListener("click", () => {
      if (!state || !canLocalHumanAct() || state.phase !== "await_move") return;
      if (curPlayer().boardSlot === slot) onRelease();
    });
  });

  el("btnLeaderboard").addEventListener("click", () => {
    renderLeaderboard();
    el("modalLeaderboard").classList.add("open");
  });
  el("btnCloseLb").addEventListener("click", () => el("modalLeaderboard").classList.remove("open"));
  el("modalLeaderboard").addEventListener("click", (e) => {
    if (e.target === el("modalLeaderboard")) el("modalLeaderboard").classList.remove("open");
  });

  const clearLbConfirm = createTwoStepConfirm(
    "btnClearLb",
    () => t("✓ Confirm?", "✓ నిర్ధారించు?"),
    () => tr("btnResetLb"),
    () => {
      safeWriteJSON(LB_KEY, {});
      renderLeaderboard();
    }
  );

  el("btnRules").addEventListener("click", () => el("modalRules").classList.add("open"));
  el("btnCloseRules").addEventListener("click", () => el("modalRules").classList.remove("open"));
  el("modalRules").addEventListener("click", (e) => {
    if (e.target === el("modalRules")) el("modalRules").classList.remove("open");
  });

  function syncSoundButtons(): void {
    const on = Sound.isEnabled();
    el("btnSound").textContent = on ? "🔊 ON" : "🔇 OFF";
    el("btnSound").setAttribute("aria-pressed", String(!on));
    const masterBtn = document.getElementById("btnMasterMute");
    if (masterBtn) {
      masterBtn.textContent = on ? "🔊 ON" : "🔇 OFF";
      masterBtn.setAttribute("aria-pressed", String(!on));
    }
    const masterSlider = document.getElementById("masterVolumeSlider") as HTMLInputElement | null;
    const masterPct = document.getElementById("masterVolumePct");
    const mVol = Math.round(Sound.getPrefs().masterVolume * 100);
    if (masterSlider) {
      masterSlider.value = String(mVol);
      masterSlider.style.setProperty("--pct", `${mVol}%`);
      masterSlider.disabled = !on;
    }
    if (masterPct) masterPct.textContent = `${mVol}%`;
  }

  function renderAudioSettings(): void {
    syncSoundButtons();
    const list = document.getElementById("audioSfxList");
    if (!list) return;
    const prefs = Sound.getPrefs();
    list.innerHTML = "";
    SFX_DEFS.forEach((def) => {
      const ep = prefs.effects[def.id];
      const pct = Math.round(ep.volume * 100);
      const effMuted = ep.muted || prefs.masterMuted;

      const row = document.createElement("div");
      row.className = `audio-sfx-row${effMuted ? " is-muted" : ""}`;

      const labelWrap = document.createElement("div");
      labelWrap.className = "audio-sfx-label";
      const title = document.createElement("strong");
      title.textContent = t(def.en, def.te);
      const hint = document.createElement("span");
      hint.textContent = t(def.hintEn, def.hintTe);
      labelWrap.append(title, hint);

      const slider = document.createElement("input");
      slider.type = "range";
      slider.className = "audio-range audio-sfx-slider";
      slider.min = "0";
      slider.max = "100";
      slider.step = "1";
      slider.value = String(pct);
      slider.style.setProperty("--pct", `${pct}%`);
      slider.disabled = effMuted;
      slider.setAttribute("aria-label", `${t(def.en, def.te)} ${t("volume", "వాల్యూమ్")}`);

      const pctEl = document.createElement("span");
      pctEl.className = "audio-pct audio-sfx-pct";
      pctEl.textContent = `${pct}%`;

      const testBtn = document.createElement("button");
      testBtn.type = "button";
      testBtn.className = "btn btn-sm audio-icon-btn audio-sfx-test";
      testBtn.textContent = "▶";
      testBtn.title = t("Test sound", "సౌండ్ విను");
      testBtn.setAttribute("aria-label", `${t("Test", "విను")} ${t(def.en, def.te)}`);
      testBtn.disabled = effMuted || pct === 0;

      const muteBtn = document.createElement("button");
      muteBtn.type = "button";
      muteBtn.className = "btn btn-sm audio-icon-btn audio-sfx-mute";
      muteBtn.textContent = ep.muted ? "🔇" : "🔊";
      muteBtn.title = ep.muted ? t("Unmute", "అన్‌మ్యూట్") : t("Mute", "మ్యూట్");
      muteBtn.setAttribute("aria-label", `${ep.muted ? t("Unmute", "అన్‌మ్యూట్") : t("Mute", "మ్యూట్")} ${t(def.en, def.te)}`);
      muteBtn.setAttribute("aria-pressed", String(ep.muted));

      slider.addEventListener("input", () => {
        const v = Number(slider.value);
        Sound.setEffectVolume(def.id, v / 100);
        slider.style.setProperty("--pct", `${v}%`);
        pctEl.textContent = `${v}%`;
        testBtn.disabled = ep.muted || prefs.masterMuted || v === 0;
      });
      slider.addEventListener("change", () => {
        if (!prefs.masterMuted && !prefs.effects[def.id].muted) Sound.preview(def.id);
      });

      testBtn.addEventListener("click", () => Sound.preview(def.id));
      muteBtn.addEventListener("click", () => {
        const nextMuted = !Sound.getPrefs().effects[def.id].muted;
        Sound.setEffectMuted(def.id, nextMuted);
        renderAudioSettings();
      });

      row.append(labelWrap, slider, pctEl, testBtn, muteBtn);
      list.appendChild(row);
    });
  }

  function openAudioSettings(): void {
    renderAudioSettings();
    el("modalSettings").classList.add("open");
  }

  el("btnSound").addEventListener("click", () => {
    Sound.toggle();
    syncSoundButtons();
    if (el("modalSettings").classList.contains("open")) renderAudioSettings();
  });

  el("btnAudioSettings").addEventListener("click", openAudioSettings);
  el("btnSetupAudio").addEventListener("click", openAudioSettings);
  el("btnCloseSettings").addEventListener("click", () => el("modalSettings").classList.remove("open"));
  el("modalSettings").addEventListener("click", (e) => {
    if (e.target === el("modalSettings")) el("modalSettings").classList.remove("open");
  });

  el("btnMasterMute").addEventListener("click", () => {
    Sound.toggle();
    renderAudioSettings();
  });

  el<HTMLInputElement>("masterVolumeSlider").addEventListener("input", (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    Sound.setMasterVolume(v / 100);
    syncSoundButtons();
  });

  el("btnResetAudio").addEventListener("click", () => {
    Sound.resetPrefs();
    renderAudioSettings();
  });

  syncSoundButtons();

  const btnFullscreen = document.getElementById("btnFullscreen");
  const getFullscreenEl = (): Element | null =>
    document.fullscreenElement ||
    (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement ||
    null;
  const isFullscreenSupported = (): boolean =>
    Boolean(
      document.fullscreenEnabled ||
      (document as Document & { webkitFullscreenEnabled?: boolean }).webkitFullscreenEnabled
    );
  const updateFullscreenBtn = (): void => {
    if (!btnFullscreen) return;
    if (!isFullscreenSupported()) {
      btnFullscreen.style.display = "none";
      return;
    }
    btnFullscreen.style.display = "inline-flex";
    const active = Boolean(getFullscreenEl());
    btnFullscreen.textContent = tr(active ? "btnExitFullscreen" : "btnFullscreen");
    btnFullscreen.setAttribute("aria-pressed", String(active));
  };
  if (btnFullscreen) {
    btnFullscreen.addEventListener("click", () => {
      try {
        if (getFullscreenEl()) {
          const exit =
            document.exitFullscreen ||
            (document as Document & { webkitExitFullscreen?: () => Promise<void> }).webkitExitFullscreen;
          if (exit) exit.call(document)?.catch?.(() => {});
        } else {
          const docEl = document.documentElement as HTMLElement & {
            webkitRequestFullscreen?: () => Promise<void>;
          };
          const req = docEl.requestFullscreen || docEl.webkitRequestFullscreen;
          if (req) req.call(docEl)?.catch?.(() => {});
        }
      } catch {}
    });
    document.addEventListener("fullscreenchange", updateFullscreenBtn);
    document.addEventListener("webkitfullscreenchange", updateFullscreenBtn);
  }

  // Unlock Web Audio cleanly on first interaction for mobile & iframe browsers
  document.addEventListener("pointerdown", () => Sound.unlock(), { once: true });
  document.addEventListener("keydown", () => Sound.unlock(), { once: true });

  /* Online Lobby UI bindings */
  function populateNetTokenSelect(): void {
    const sel = el<HTMLSelectElement>("netPlayerToken");
    const prevVal = validToken(sel.value || "chinta");
    sel.innerHTML = TOKEN_KEYS.map(
      (tk) => `<option value="${tk}">${t(TOKENS[tk].en, TOKENS[tk].te)}</option>`
    ).join("");
    sel.value = prevVal;
    el("netTokenPreview").innerHTML = TOKENS[prevVal].svg();
  }

  function applyLanguage(lang: Lang, swapDefaultNames = false): void {
    curLang = lang === "te" ? "te" : "en";
    document.documentElement.lang = curLang;
    try {
      localStorage.setItem(LANG_KEY, curLang);
    } catch {}

    const logoGlyph = document.getElementById("brandLogoGlyph");
    if (logoGlyph) logoGlyph.textContent = curLang === "te" ? "అ" : "A";

    const langBtn = document.getElementById("btnLang");
    if (langBtn) langBtn.textContent = curLang === "te" ? "English" : "తెలుగు";

    document.querySelectorAll<HTMLElement>("[data-i18n]").forEach((node) => {
      const k = node.dataset.i18n as keyof typeof I18N.en;
      if (k && k in I18N[curLang]) node.textContent = I18N[curLang][k];
    });
    document.querySelectorAll<HTMLElement>("[data-i18n-html]").forEach((node) => {
      const k = node.dataset.i18nHtml as keyof typeof I18N.en;
      if (k && k in I18N[curLang]) node.innerHTML = I18N[curLang][k];
    });
    document.querySelectorAll<HTMLInputElement>("[data-i18n-placeholder]").forEach((node) => {
      const k = node.dataset.i18nPlaceholder as keyof typeof I18N.en;
      if (k && k in I18N[curLang]) node.placeholder = I18N[curLang][k];
    });
    document.querySelectorAll<HTMLElement>("[data-i18n-title]").forEach((node) => {
      const k = node.dataset.i18nTitle as keyof typeof I18N.en;
      if (k && k in I18N[curLang]) node.title = I18N[curLang][k];
    });

    if (swapDefaultNames) {
      SEAT_ORDER.forEach((sid, idx) => {
        const enDef = `Player ${idx + 1}`;
        const teDef = `ఆటగాడు ${idx + 1}`;
        if (setupDraft[sid].name === enDef || setupDraft[sid].name === teDef) {
          setupDraft[sid].name = t(enDef, teDef);
        }
      });
    }

    const curTheme = document.documentElement.getAttribute("data-theme") || "mud";
    applyTheme(curTheme);
    populateNetTokenSelect();
    renderSetupRows();
    renderOnlineLobby();
    refreshResumeStrip();
    if (!Net.roomCode) setNetBadge(t("⚪ Ready", "⚪ సిద్ధం"));
    document.querySelectorAll(".bhandaram-label").forEach((lbl) => {
      lbl.textContent = t("CENTER", "భండారం");
    });
    if (state) renderGame();
    if (el("modalLeaderboard").classList.contains("open")) renderLeaderboard();
    if (el("modalSettings").classList.contains("open")) renderAudioSettings();
    restartConfirm.refresh();
    clearLbConfirm.refresh();
    updateFullscreenBtn();
  }

  el("btnLang").addEventListener("click", () => {
    applyLanguage(curLang === "en" ? "te" : "en", true);
  });

  el<HTMLSelectElement>("netPlayerToken").addEventListener("change", (e) => {
    const target = e.target as HTMLSelectElement;
    el("netTokenPreview").innerHTML = TOKENS[validToken(target.value)].svg();
  });

  el("btnCreateOnlineRoom").addEventListener("click", () => {
    if (Net.connecting) return;
    openHostPeer(genRoomCode(), false);
  });
  const handleJoinRoomClick = () => {
    if (Net.connecting) return;
    const input = el<HTMLInputElement>("netJoinCode");
    const code = input.value.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 6);
    input.value = code;
    if (!/^[A-Z0-9]{4,6}$/.test(code)) {
      el("netErr").textContent = t("Enter a valid room code.", "సరైన రూమ్ కోడ్ వేయండి.");
      return;
    }
    connectGuestPeer(code, false);
  };
  el("btnJoinOnlineRoom").addEventListener("click", handleJoinRoomClick);
  el<HTMLInputElement>("netJoinCode").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleJoinRoomClick();
    }
  });
  el("btnStartOnlineMatch").addEventListener("click", startOnlineMatchAsHost);
  el("btnLeaveOnlineRoom").addEventListener("click", leaveOnlineRoomCleanly);
  el("netFillBots").addEventListener("change", renderOnlineLobby);

  el("btnCopyRoomCode").addEventListener("click", () => {
    if (!Net.roomCode) return;
    copyTextSafe(Net.roomCode).then((ok) => {
      if (!ok) return;
      el("btnCopyRoomCode").textContent = t("✓ Copied", "✓ కాపీ");
      setTimeout(() => {
        el("btnCopyRoomCode").textContent = tr("btnCopyCode");
      }, 1400);
    });
  });

  el("btnCopyInviteLink").addEventListener("click", () => {
    if (!Net.roomCode) return;
    const base = window.location.href.split("?")[0];
    const link = `${base}?room=${Net.roomCode}`;
    copyTextSafe(link).then((ok) => {
      if (!ok) return;
      el("btnCopyInviteLink").textContent = t("✓ Copied", "✓ కాపీ");
      setTimeout(() => {
        el("btnCopyInviteLink").textContent = tr("btnCopyLink");
      }, 1400);
    });
  });

  /* TV Remote / Smart TV D-Pad Spatial Navigation & Keyboard Accessibility */
  function getActiveFocusRoot(): HTMLElement {
    const modalIds = ["modalWinner", "modalSettings", "modalLeaderboard", "modalRules"];
    for (const id of modalIds) {
      const m = document.getElementById(id);
      if (m && m.classList.contains("open")) return m;
    }
    return document.body;
  }

  function getFocusableTargets(root: HTMLElement): HTMLElement[] {
    const sel = [
      'button:not(:disabled):not([tabindex="-1"])',
      'input:not(:disabled):not([type="hidden"]):not([tabindex="-1"])',
      'select:not(:disabled):not([tabindex="-1"])',
      'summary:not([tabindex="-1"])',
      '[role="button"]:not([tabindex="-1"])',
    ].join(",");

    const items: HTMLElement[] = [];
    root.querySelectorAll<HTMLElement>(sel).forEach((node) => {
      if (node.closest(".screen:not(.active)")) return;
      if (node.closest(".modal-backdrop:not(.open)")) return;
      const details = node.closest("details");
      if (details && !details.open && node.tagName !== "SUMMARY") return;
      const rect = node.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4) return;
      const style = window.getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return;
      items.push(node);
    });
    return items;
  }

  function moveSpatialFocus(dir: "up" | "down" | "left" | "right"): boolean {
    const root = getActiveFocusRoot();
    const candidates = getFocusableTargets(root);
    if (!candidates.length) return false;

    const current = document.activeElement as HTMLElement | null;
    if (!current || !candidates.includes(current)) {
      const target = candidates[0];
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
      return true;
    }

    const cr = current.getBoundingClientRect();
    const cx = cr.left + cr.width / 2;
    const cy = cr.top + cr.height / 2;

    let best: HTMLElement | null = null;
    let bestScore = Infinity;

    for (const elCand of candidates) {
      if (elCand === current) continue;
      const r = elCand.getBoundingClientRect();
      const tx = r.left + r.width / 2;
      const ty = r.top + r.height / 2;
      const dx = tx - cx;
      const dy = ty - cy;

      let primary = 0;
      let cross = 0;
      if (dir === "right") {
        if (dx <= 8) continue;
        primary = dx;
        cross = Math.abs(dy);
      } else if (dir === "left") {
        if (dx >= -8) continue;
        primary = -dx;
        cross = Math.abs(dy);
      } else if (dir === "down") {
        if (dy <= 8) continue;
        primary = dy;
        cross = Math.abs(dx);
      } else {
        if (dy >= -8) continue;
        primary = -dy;
        cross = Math.abs(dx);
      }

      // Strongly favor elements aligned along the pressed axis
      const score = primary + cross * 2.25;
      if (score < bestScore) {
        bestScore = score;
        best = elCand;
      }
    }

    if (best) {
      best.focus({ preventScroll: true });
      best.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
      return true;
    }
    return false;
  }

  document.addEventListener("keydown", (e) => {
    const active = document.activeElement as HTMLElement | null;
    const tag = active?.tagName || "";
    const inputType = tag === "INPUT" ? ((active as HTMLInputElement).type || "").toLowerCase() : "";
    const isRangeInput = tag === "INPUT" && inputType === "range";
    const isTextInput =
      tag === "INPUT" && !["checkbox", "radio", "button", "submit", "range"].includes(inputType);
    const isEditable = isTextInput || tag === "TEXTAREA";

    // Handle Back / Escape (also supports Smart TV remote Back keys)
    if (
      e.code === "Escape" ||
      e.key === "GoBack" ||
      e.key === "BrowserBack" ||
      (e.key === "Backspace" && !isEditable)
    ) {
      if (el("modalSettings").classList.contains("open")) {
        e.preventDefault();
        el("modalSettings").classList.remove("open");
        return;
      }
      if (el("modalLeaderboard").classList.contains("open")) {
        e.preventDefault();
        el("modalLeaderboard").classList.remove("open");
        return;
      }
      if (el("modalRules").classList.contains("open")) {
        e.preventDefault();
        el("modalRules").classList.remove("open");
        return;
      }
      if (el("modalWinner").classList.contains("open")) {
        e.preventDefault();
        Confetti.clear();
        el("modalWinner").classList.remove("open");
        return;
      }
      if (
        (e.key === "GoBack" || e.key === "BrowserBack") &&
        (el("screen-setup").classList.contains("active") ||
          el("screen-online").classList.contains("active"))
      ) {
        e.preventDefault();
        goHome();
        return;
      }
    }

    // Activate role="button" controls (brand, cowrie tray, home pocket, legal cell) via Enter/Space
    if (
      !e.repeat &&
      (e.code === "Enter" || e.code === "Space") &&
      active &&
      active.getAttribute("role") === "button" &&
      active.tagName !== "BUTTON"
    ) {
      e.preventDefault();
      active.click();
      return;
    }

    // D-pad / Arrow spatial navigation for Smart TVs & keyboard users
    if (
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      (e.key === "ArrowUp" || e.key === "ArrowDown" || e.key === "ArrowLeft" || e.key === "ArrowRight")
    ) {
      if (isEditable) return;
      if (tag === "SELECT" && (e.key === "ArrowUp" || e.key === "ArrowDown")) return;
      if (isRangeInput && (e.key === "ArrowLeft" || e.key === "ArrowRight")) return;
      const dir =
        e.key === "ArrowUp"
          ? "up"
          : e.key === "ArrowDown"
          ? "down"
          : e.key === "ArrowLeft"
          ? "left"
          : "right";
      if (moveSpatialFocus(dir)) {
        e.preventDefault();
        return;
      }
    }

    if (
      !e.repeat &&
      (e.code === "Space" || e.code === "Enter") &&
      el("screen-game").classList.contains("active")
    ) {
      if (tag === "BUTTON" || tag === "INPUT" || tag === "SELECT" || tag === "SUMMARY") return;
      if (active?.getAttribute("role") === "button") return;
      if (!el<HTMLButtonElement>("btnThrow").disabled) {
        e.preventDefault();
        onThrow();
      }
    }
  });

  /* Initialize Theme, Language, UI & Auto-Save / Auto-Rejoin */
  initTheme();
  applyLanguage(curLang, true);
  syncModeButtons();
  ensureCowrieNodes([1, 0, 1, 0]);

  const urlRoom = new URLSearchParams(window.location.search).get("room");
  if (urlRoom) {
    el<HTMLInputElement>("netJoinCode").value = urlRoom.toUpperCase().slice(0, 6);
    showScreen("online");
  } else {
    const savedOnline = safeReadSessionJSON<SavedOnlineSession>(ONLINE_SAVE_KEY);
    if (
      savedOnline &&
      savedOnline.roomCode &&
      Date.now() - (savedOnline.savedAt || 0) < 2 * 60 * 60 * 1000
    ) {
      if (isAutoRejoinEnabled() && savedOnline.state && isValidGameState(savedOnline.state) && savedOnline.state.phase !== "ended") {
        if (document.readyState === "complete") {
          resumeSavedOnlineSession(savedOnline);
        } else {
          window.addEventListener("load", () => resumeSavedOnlineSession(savedOnline), { once: true });
        }
      }
    }
  }
}
