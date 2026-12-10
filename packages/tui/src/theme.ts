export interface ThemePalette {
  name: string;
  fg: string;
  muted: string;
  border: string;
  accent: string;
  userHeader: string;
  assistantHeader: string;
  success: string;
  warning: string;
  error: string;
  magenta: string;
  selectedBg: string;
  selectedFg: string;
  selectedMutedFg: string;
  statusBg: string;
  statusFg: string;
  badgeBg: string;
  diffAdd: string;
  diffDel: string;
  diffHunk: string;
  searchHitBg: string;
  searchHitFg: string;
  inputBg: string;
  inputFg: string;
  inputAccent: string;
  menuBg: string;
  menuActiveBg: string;
  menuSessionsBg: string;
  menuSearch: string;
  menuCommands: string;
  menuTools: string;
  menuView: string;
  selectionBg: string;
  selectionFg: string;
}

export interface GlyphSet {
  topLeft: string;
  topRight: string;
  bottomLeft: string;
  bottomRight: string;
  horiz: string;
  vert: string;
  teeLeft: string;
  teeRight: string;
  branchCollapsed: string;
  branchExpanded: string;
  branchReply: string;
  treeItem: string;
  treeLast: string;
  star: string;
  check: string;
  cross: string;
  spinner: readonly string[];
}

export const UNICODE_GLYPHS: GlyphSet = {
  topLeft: "┌",
  topRight: "┐",
  bottomLeft: "└",
  bottomRight: "┘",
  horiz: "─",
  vert: "│",
  teeLeft: "├",
  teeRight: "┤",
  branchCollapsed: "├─▶",
  branchExpanded: "├─▼",
  branchReply: "└─▶",
  treeItem: "├──",
  treeLast: "└──",
  star: "★",
  check: "✓",
  cross: "✗",
  spinner: ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"],
};

export const ASCII_GLYPHS: GlyphSet = {
  topLeft: "+",
  topRight: "+",
  bottomLeft: "+",
  bottomRight: "+",
  horiz: "-",
  vert: "|",
  teeLeft: "+",
  teeRight: "+",
  branchCollapsed: "+->",
  branchExpanded: "+-v",
  branchReply: "\\->",
  treeItem: "+--",
  treeLast: "\\--",
  star: "*",
  check: "OK",
  cross: "X",
  spinner: ["-", "\\", "|", "/"],
};

export const THEMES: Record<string, ThemePalette> = {
  "catppuccin-mocha": {
    name: "catppuccin-mocha",
    fg: "\x1b[38;2;205;214;244m",
    muted: "\x1b[38;2;166;173;200m",
    border: "\x1b[38;2;88;91;112m",
    accent: "\x1b[38;2;137;180;250m",
    userHeader: "\x1b[38;2;116;199;236m",
    assistantHeader: "\x1b[38;2;203;166;247m",
    success: "\x1b[38;2;166;227;161m",
    warning: "\x1b[38;2;249;226;175m",
    error: "\x1b[38;2;243;139;168m",
    magenta: "\x1b[38;2;245;194;231m",
    selectedBg: "\x1b[48;2;54;58;79m",
    selectedFg: "\x1b[38;2;255;255;255m",
    selectedMutedFg: "\x1b[38;2;205;214;244m",
    statusBg: "\x1b[48;2;30;30;46m",
    statusFg: "\x1b[38;2;205;214;244m",
    badgeBg: "\x1b[48;2;49;50;68m",
    diffAdd: "\x1b[38;2;166;227;161m",
    diffDel: "\x1b[38;2;243;139;168m",
    diffHunk: "\x1b[38;2;137;220;235m",
    searchHitBg: "\x1b[48;2;249;226;175m",
    searchHitFg: "\x1b[38;2;17;17;27m",
    inputBg: "\x1b[48;2;20;42;56m",
    inputFg: "\x1b[38;2;235;245;255m",
    inputAccent: "\x1b[38;2;166;227;161m",
    menuBg: "\x1b[48;2;37;39;58m",
    menuActiveBg: "\x1b[48;2;38;79;120m",
    menuSessionsBg: "\x1b[48;2;31;58;95m",
    menuSearch: "\x1b[38;2;148;226;213m",
    menuCommands: "\x1b[38;2;203;166;247m",
    menuTools: "\x1b[38;2;250;179;135m",
    menuView: "\x1b[38;2;116;199;236m",
    selectionBg: "\x1b[48;2;38;79;120m",
    selectionFg: "\x1b[38;2;255;255;255m",
  },
  "vscode-dark": {
    name: "vscode-dark",
    fg: "\x1b[38;2;212;212;212m",
    muted: "\x1b[38;2;140;140;140m",
    border: "\x1b[38;2;68;68;68m",
    accent: "\x1b[38;2;86;156;214m",
    userHeader: "\x1b[38;2;78;201;176m",
    assistantHeader: "\x1b[38;2;197;134;192m",
    success: "\x1b[38;2;106;153;85m",
    warning: "\x1b[38;2;220;220;170m",
    error: "\x1b[38;2;244;71;71m",
    magenta: "\x1b[38;2;197;134;192m",
    selectedBg: "\x1b[48;2;4;57;94m",
    selectedFg: "\x1b[38;2;255;255;255m",
    selectedMutedFg: "\x1b[38;2;204;220;235m",
    statusBg: "\x1b[48;2;30;30;30m",
    statusFg: "\x1b[38;2;212;212;212m",
    badgeBg: "\x1b[48;2;51;51;51m",
    diffAdd: "\x1b[38;2;106;153;85m",
    diffDel: "\x1b[38;2;244;71;71m",
    diffHunk: "\x1b[38;2;156;220;254m",
    searchHitBg: "\x1b[48;2;234;92;0m",
    searchHitFg: "\x1b[38;2;255;255;255m",
    inputBg: "\x1b[48;2;24;38;52m",
    inputFg: "\x1b[38;2;240;246;252m",
    inputAccent: "\x1b[38;2;78;201;176m",
    menuBg: "\x1b[48;2;37;37;38m",
    menuActiveBg: "\x1b[48;2;4;57;94m",
    menuSessionsBg: "\x1b[48;2;14;72;118m",
    menuSearch: "\x1b[38;2;78;201;176m",
    menuCommands: "\x1b[38;2;197;134;192m",
    menuTools: "\x1b[38;2;206;145;120m",
    menuView: "\x1b[38;2;156;220;254m",
    selectionBg: "\x1b[48;2;38;79;120m",
    selectionFg: "\x1b[38;2;255;255;255m",
  },
  "tokyo-night": {
    name: "tokyo-night",
    fg: "\x1b[38;2;192;202;245m",
    muted: "\x1b[38;2;120;132;176m",
    border: "\x1b[38;2;59;66;97m",
    accent: "\x1b[38;2;122;162;247m",
    userHeader: "\x1b[38;2;125;207;255m",
    assistantHeader: "\x1b[38;2;187;154;247m",
    success: "\x1b[38;2;158;206;106m",
    warning: "\x1b[38;2;224;175;104m",
    error: "\x1b[38;2;247;118;142m",
    magenta: "\x1b[38;2;187;154;247m",
    selectedBg: "\x1b[48;2;46;60;100m",
    selectedFg: "\x1b[38;2;255;255;255m",
    selectedMutedFg: "\x1b[38;2;192;202;245m",
    statusBg: "\x1b[48;2;26;27;38m",
    statusFg: "\x1b[38;2;192;202;245m",
    badgeBg: "\x1b[48;2;41;46;66m",
    diffAdd: "\x1b[38;2;158;206;106m",
    diffDel: "\x1b[38;2;247;118;142m",
    diffHunk: "\x1b[38;2;125;207;255m",
    searchHitBg: "\x1b[48;2;224;175;104m",
    searchHitFg: "\x1b[38;2;26;27;38m",
    inputBg: "\x1b[48;2;22;36;56m",
    inputFg: "\x1b[38;2;224;232;255m",
    inputAccent: "\x1b[38;2;158;206;106m",
    menuBg: "\x1b[48;2;31;35;53m",
    menuActiveBg: "\x1b[48;2;46;60;100m",
    menuSessionsBg: "\x1b[48;2;36;52;92m",
    menuSearch: "\x1b[38;2;115;218;202m",
    menuCommands: "\x1b[38;2;187;154;247m",
    menuTools: "\x1b[38;2;255;158;100m",
    menuView: "\x1b[38;2;125;207;255m",
    selectionBg: "\x1b[48;2;51;70;124m",
    selectionFg: "\x1b[38;2;255;255;255m",
  },
  dracula: {
    name: "dracula",
    fg: "\x1b[38;2;248;248;242m",
    muted: "\x1b[38;2;154;165;206m",
    border: "\x1b[38;2;68;71;90m",
    accent: "\x1b[38;2;139;233;253m",
    userHeader: "\x1b[38;2;139;233;253m",
    assistantHeader: "\x1b[38;2;189;147;249m",
    success: "\x1b[38;2;80;250;123m",
    warning: "\x1b[38;2;241;250;140m",
    error: "\x1b[38;2;255;85;85m",
    magenta: "\x1b[38;2;255;121;198m",
    selectedBg: "\x1b[48;2;68;71;90m",
    selectedFg: "\x1b[38;2;255;255;255m",
    selectedMutedFg: "\x1b[38;2;226;230;248m",
    statusBg: "\x1b[48;2;40;42;54m",
    statusFg: "\x1b[38;2;248;248;242m",
    badgeBg: "\x1b[48;2;68;71;90m",
    diffAdd: "\x1b[38;2;80;250;123m",
    diffDel: "\x1b[38;2;255;85;85m",
    diffHunk: "\x1b[38;2;139;233;253m",
    searchHitBg: "\x1b[48;2;241;250;140m",
    searchHitFg: "\x1b[38;2;40;42;54m",
    inputBg: "\x1b[48;2;34;48;64m",
    inputFg: "\x1b[38;2;248;248;242m",
    inputAccent: "\x1b[38;2;80;250;123m",
    menuBg: "\x1b[48;2;52;55;70m",
    menuActiveBg: "\x1b[48;2;98;114;164m",
    menuSessionsBg: "\x1b[48;2;62;74;110m",
    menuSearch: "\x1b[38;2;139;233;253m",
    menuCommands: "\x1b[38;2;189;147;249m",
    menuTools: "\x1b[38;2;255;184;108m",
    menuView: "\x1b[38;2;255;121;198m",
    selectionBg: "\x1b[48;2;98;114;164m",
    selectionFg: "\x1b[38;2;255;255;255m",
  },
  "high-contrast": {
    name: "high-contrast",
    fg: "\x1b[97m",
    muted: "\x1b[37m",
    border: "\x1b[90m",
    accent: "\x1b[96m",
    userHeader: "\x1b[94m",
    assistantHeader: "\x1b[95m",
    success: "\x1b[92m",
    warning: "\x1b[93m",
    error: "\x1b[91m",
    magenta: "\x1b[95m",
    selectedBg: "\x1b[100m",
    selectedFg: "\x1b[97m",
    selectedMutedFg: "\x1b[37m",
    statusBg: "\x1b[40m",
    statusFg: "\x1b[97m",
    badgeBg: "\x1b[40m",
    diffAdd: "\x1b[92m",
    diffDel: "\x1b[91m",
    diffHunk: "\x1b[96m",
    searchHitBg: "\x1b[103m",
    searchHitFg: "\x1b[30m",
    inputBg: "\x1b[44m",
    inputFg: "\x1b[97m",
    inputAccent: "\x1b[92m",
    menuBg: "\x1b[40m",
    menuActiveBg: "\x1b[44m",
    menuSessionsBg: "\x1b[40m",
    menuSearch: "\x1b[96m",
    menuCommands: "\x1b[95m",
    menuTools: "\x1b[93m",
    menuView: "\x1b[94m",
    selectionBg: "\x1b[44m",
    selectionFg: "\x1b[97m",
  },
  nord: {
    name: "nord",
    fg: "\x1b[38;2;216;222;233m",
    muted: "\x1b[38;2;143;156;179m",
    border: "\x1b[38;2;76;86;106m",
    accent: "\x1b[38;2;136;192;208m",
    userHeader: "\x1b[38;2;129;161;193m",
    assistantHeader: "\x1b[38;2;180;142;173m",
    success: "\x1b[38;2;163;190;140m",
    warning: "\x1b[38;2;235;203;139m",
    error: "\x1b[38;2;191;97;106m",
    magenta: "\x1b[38;2;180;142;173m",
    selectedBg: "\x1b[48;2;67;95;128m",
    selectedFg: "\x1b[38;2;255;255;255m",
    selectedMutedFg: "\x1b[38;2;216;222;233m",
    statusBg: "\x1b[48;2;46;52;64m",
    statusFg: "\x1b[38;2;236;239;244m",
    badgeBg: "\x1b[48;2;59;66;82m",
    diffAdd: "\x1b[38;2;163;190;140m",
    diffDel: "\x1b[38;2;191;97;106m",
    diffHunk: "\x1b[38;2;136;192;208m",
    searchHitBg: "\x1b[48;2;235;203;139m",
    searchHitFg: "\x1b[38;2;46;52;64m",
    inputBg: "\x1b[48;2;36;58;74m",
    inputFg: "\x1b[38;2;236;239;244m",
    inputAccent: "\x1b[38;2;163;190;140m",
    menuBg: "\x1b[48;2;59;66;82m",
    menuActiveBg: "\x1b[48;2;67;95;128m",
    menuSessionsBg: "\x1b[48;2;46;68;92m",
    menuSearch: "\x1b[38;2;143;188;187m",
    menuCommands: "\x1b[38;2;180;142;173m",
    menuTools: "\x1b[38;2;208;135;112m",
    menuView: "\x1b[38;2;136;192;208m",
    selectionBg: "\x1b[48;2;67;95;128m",
    selectionFg: "\x1b[38;2;255;255;255m",
  },
  "ansi-16": {
    name: "ansi-16",
    fg: "\x1b[39m",
    muted: "\x1b[90m",
    border: "\x1b[90m",
    accent: "\x1b[36m",
    userHeader: "\x1b[34m",
    assistantHeader: "\x1b[35m",
    success: "\x1b[32m",
    warning: "\x1b[33m",
    error: "\x1b[31m",
    magenta: "\x1b[35m",
    selectedBg: "\x1b[100m",
    selectedFg: "\x1b[97m",
    selectedMutedFg: "\x1b[37m",
    statusBg: "\x1b[40m",
    statusFg: "\x1b[37m",
    badgeBg: "\x1b[40m",
    diffAdd: "\x1b[32m",
    diffDel: "\x1b[31m",
    diffHunk: "\x1b[36m",
    searchHitBg: "\x1b[43m",
    searchHitFg: "\x1b[30m",
    inputBg: "\x1b[44m",
    inputFg: "\x1b[97m",
    inputAccent: "\x1b[92m",
    menuBg: "\x1b[40m",
    menuActiveBg: "\x1b[44m",
    menuSessionsBg: "\x1b[40m",
    menuSearch: "\x1b[96m",
    menuCommands: "\x1b[95m",
    menuTools: "\x1b[93m",
    menuView: "\x1b[94m",
    selectionBg: "\x1b[44m",
    selectionFg: "\x1b[97m",
  },
};

export const NO_COLOR_THEME: ThemePalette = {
  name: "no-color",
  fg: "",
  muted: "",
  border: "",
  accent: "",
  userHeader: "",
  assistantHeader: "",
  success: "",
  warning: "",
  error: "",
  magenta: "",
  selectedBg: "",
  selectedFg: "",
  selectedMutedFg: "",
  statusBg: "",
  statusFg: "",
  badgeBg: "",
  diffAdd: "",
  diffDel: "",
  diffHunk: "",
  searchHitBg: "",
  searchHitFg: "",
  inputBg: "",
  inputFg: "",
  inputAccent: "",
  menuBg: "",
  menuActiveBg: "",
  menuSessionsBg: "",
  menuSearch: "",
  menuCommands: "",
  menuTools: "",
  menuView: "",
  selectionBg: "",
  selectionFg: "",
};

export function isNoColorEnv(): boolean {
  return process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== "";
}

export function supportsTrueColor(): boolean {
  if (isNoColorEnv()) return false;
  const ct = (process.env.COLORTERM ?? "").toLowerCase();
  if (ct === "truecolor" || ct === "24bit") return true;
  if (process.env.WT_SESSION) return true; // Windows Terminal supports 24-bit color
  const tp = (process.env.TERM_PROGRAM ?? "").toLowerCase();
  if (
    tp === "vscode" ||
    tp === "wezterm" ||
    tp === "iterm.app" ||
    tp === "alacritty" ||
    tp === "ghostty" ||
    tp === "kitty" ||
    tp === "hyper" ||
    tp === "mintty"
  ) {
    return true;
  }
  return false;
}

export function resolveTheme(name: string, noColor = isNoColorEnv()): ThemePalette {
  if (noColor) return NO_COLOR_THEME;
  if (!supportsTrueColor() && name !== "high-contrast") {
    return THEMES["ansi-16"]!;
  }
  return THEMES[name] ?? THEMES["catppuccin-mocha"]!;
}

export function colorByName(theme: ThemePalette, color: string): string {
  switch (color.toLowerCase()) {
    case "green":
      return theme.success;
    case "red":
      return theme.error;
    case "yellow":
      return theme.warning;
    case "magenta":
      return theme.magenta;
    case "blue":
    case "cyan":
      return theme.accent;
    default:
      return theme.fg;
  }
}
