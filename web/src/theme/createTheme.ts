// The MUI theme of Philotes, built from tokens.json for one mode. Screens never write a colour, font size,
// radius or shadow: they read the palette, the typography variants and these overrides.
import { enUS, ptBR } from "@mui/material/locale";
import { alpha, createTheme as createMuiTheme, type Theme } from "@mui/material/styles";
import { deriveBrand, type Brand } from "./brand";
import tokens from "./tokens.json";

export type ThemeMode = "light" | "dark";

declare module "@mui/material/styles" {
  interface Palette {
    brand: Pick<Brand, "main" | "contrastText" | "text" | "tint" | "focus" | "control">;
  }
  interface PaletteOptions {
    brand?: Pick<Brand, "main" | "contrastText" | "text" | "tint" | "focus" | "control">;
  }
}

type TypeStep = { fontSize: number; lineHeight: number; fontWeight: number; letterSpacing: number };

const rem = (px: number) => `${px / 16}rem`;
const pxs = (v: number) => `${v}px`;
const typeVariant = ({ fontSize, lineHeight, fontWeight, letterSpacing }: TypeStep) => ({
  fontSize: rem(fontSize),
  lineHeight: `${lineHeight / fontSize}`,
  fontWeight,
  letterSpacing: letterSpacing ? `${letterSpacing}px` : 0,
});
const easing = (v: number[]) => `cubic-bezier(${v.join(",")})`;
const ms = (v: number) => `${v}ms`;

// The same edge as theme.breakpoints.down("sm"), usable where no theme exists yet.
export const SM_DOWN = `@media (max-width:${tokens.breakpoint.sm - 0.05}px)`;

// Field height in rem so it grows with the text size (200 % zoom); the input content is 1.4375em tall.
const FIELD_PAD_BLOCK = "calc((var(--ph-field-h) - 1.4375em) / 2)";

export function createAppTheme(mode: ThemeMode, language = "en"): Theme {
  const t = tokens.semantic[mode];
  const r = tokens.radius;
  const ty = tokens.typography.scale;
  const motion = tokens.motion;
  const isLight = mode === "light";
  const brand = deriveBrand(t.brandDefault, mode, t.bg);

  const accentText = brand.text;
  const selectedBg = brand.tint;
  // Selected = bold primary line plus a 1px inset outline (≥ 3:1 cue that does not rely on the fill alone).
  const selectedMark = {
    fontWeight: 600,
    "& .MuiListItemText-primary": { fontWeight: 600 },
    boxShadow: `inset 0 0 0 1px ${accentText}`,
  };
  const rowEdge = (...sides: string[]) =>
    [`inset 0 1px 0 ${accentText}`, `inset 0 -1px 0 ${accentText}`, ...sides.map((s) => `inset ${s} 0 0 ${accentText}`)].join(", ");

  // Controls sit one step above the surface that holds them. Each surface sets the three variables:
  // the page (dotted canvas), paper, and raised surfaces (dialogs, menus).
  const rowVar = { page: t.bg.surface, paper: t.bg.surface, raised: t.bg.raised };
  const fillVar = { page: isLight ? t.bg.surface : t.bg.subtle, paper: t.bg.subtle, raised: isLight ? t.bg.subtle : t.bg.hover };
  const hoverVar = { page: t.bg.hover, paper: t.bg.hover, raised: isLight ? t.bg.hover : t.bg.selected };
  const surfaceVars = (s: keyof typeof rowVar) => ({
    "--ph-control-fill": fillVar[s],
    "--ph-control-hover": hoverVar[s],
    "--ph-row-fill": rowVar[s],
  });
  // A container with its own opaque fill (alert, snackbar): controls inside are transparent.
  const ownSurfaceVars = {
    "--ph-control-fill": "transparent",
    "--ph-control-hover": "color-mix(in srgb, currentColor 8%, transparent)",
    "--ph-row-fill": "transparent",
  };
  const FILL = "var(--ph-control-fill)";
  const HOVER = "var(--ph-control-hover)";
  const ROW = "var(--ph-row-fill)";
  // On touch screens MUI resets the hover to transparent; here it returns to the resting fill.
  const filled = (hoverSel = "&:hover") => ({
    backgroundColor: FILL,
    [hoverSel]: { backgroundColor: HOVER },
    "@media (hover: none)": { [hoverSel]: { backgroundColor: FILL } },
  });

  const status = (key: keyof typeof t.status) => ({
    main: t.status[key].fg,
    light: t.status[key].bg,
    dark: t.status[key].fg,
    contrastText: isLight ? "#ffffff" : "#181818",
  });

  const focusRing = { outline: `2px solid ${brand.focus}`, outlineOffset: "2px" };
  // Inside clipping containers (tabs scroller, menu list, scrolling table) an outside ring would be cut.
  const insetFocusRing = { outline: `2px solid ${brand.focus}`, outlineOffset: "-2px" };

  const shadows = Array.from({ length: 25 }, (_, i) =>
    i === 0 ? "none" : i === 1 ? t.shadow.sm : i < 6 ? t.shadow.md : t.shadow.lg,
  ) as Theme["shadows"];

  return createMuiTheme(
    {
      palette: {
        mode,
        contrastThreshold: 4.5,
        primary: { main: brand.main, dark: brand.active, light: brand.hover, contrastText: brand.contrastText },
        secondary: { main: t.fg.muted, contrastText: t.bg.surface },
        error: status("danger"),
        warning: status("warning"),
        success: status("success"),
        info: status("info"),
        brand: { main: brand.main, contrastText: brand.contrastText, text: brand.text, tint: brand.tint, focus: brand.focus, control: brand.control },
        background: { default: t.bg.canvas, paper: t.bg.surface },
        text: { primary: t.fg.default, secondary: t.fg.muted, disabled: t.fg.disabled },
        divider: t.border.default,
        action: {
          hover: t.bg.hover,
          selected: selectedBg,
          focus: t.bg.hover,
          disabled: t.fg.disabled,
          disabledBackground: t.bg.subtle,
          active: t.fg.muted,
          hoverOpacity: 0.06,
          selectedOpacity: 0.1,
        },
      },
      shape: { borderRadius: r.md },
      spacing: 8,
      shadows,
      breakpoints: { values: tokens.breakpoint },
      zIndex: tokens.zIndex,
      transitions: {
        duration: {
          shortest: 100,
          shorter: motion.duration.fast,
          short: motion.duration.fast,
          standard: motion.duration.base,
          complex: motion.duration.slow,
          enteringScreen: motion.duration.base,
          leavingScreen: motion.duration.fast,
        },
        easing: {
          easeInOut: easing(motion.easing.standard),
          easeOut: easing(motion.easing.enter),
          easeIn: easing(motion.easing.exit),
          sharp: easing(motion.easing.standard),
        },
      },
      typography: {
        fontFamily: tokens.typography.fontFamily.ui,
        fontSize: 14,
        htmlFontSize: 16,
        fontWeightLight: 400,
        fontWeightRegular: 400,
        fontWeightMedium: 500,
        fontWeightBold: 600,
        h1: typeVariant(ty.h1),
        h2: typeVariant(ty.h2),
        h3: typeVariant(ty.h3),
        h4: typeVariant(ty.h4),
        h5: typeVariant(ty.subtitle),
        h6: typeVariant(ty.subtitle),
        subtitle1: typeVariant(ty.subtitle),
        subtitle2: typeVariant({ ...ty.small, fontWeight: 600 }),
        body1: typeVariant(ty.bodyLarge),
        body2: typeVariant(ty.small),
        button: { ...typeVariant(ty.bodyStrong), textTransform: "none" },
        caption: typeVariant(ty.caption),
        overline: { ...typeVariant(ty.overline), textTransform: "uppercase" },
      },
      components: {
        MuiCssBaseline: {
          styleOverrides: {
            "@font-face": {
              fontFamily: "Inter Variable",
              fontStyle: "normal",
              fontWeight: "100 900",
              fontDisplay: "swap",
              src: "url(/fonts/inter/InterVariable.woff2) format('woff2')",
            },
            ":root": { "--ph-field-h": rem(tokens.control.height.md) },
            [SM_DOWN]: { ":root": { "--ph-field-h": rem(tokens.control.touchTarget) } },
            html: { WebkitTextSizeAdjust: "100%" },
            body: {
              backgroundColor: t.bg.canvas,
              backgroundImage: `radial-gradient(circle at 25% 25%, ${t.canvasDots.a} 0.5px, transparent 1px), radial-gradient(circle at 75% 75%, ${t.canvasDots.b} 0.5px, transparent 1px)`,
              backgroundSize: "10px 10px",
              ...surfaceVars("page"),
              color: t.fg.default,
              fontVariantNumeric: "tabular-nums",
            },
            "*:focus-visible": focusRing,
            '[role="region"][tabindex="0"]:focus-visible, [role="log"][tabindex="0"]:focus-visible': insetFocusRing,
            // Screen-reader only. top/left 0: otherwise the absolute box keeps its static position and can
            // escape a scrolling area, adding a horizontal scrollbar.
            ".ph-visually-hidden": {
              position: "absolute !important",
              top: 0,
              left: 0,
              width: "1px",
              height: "1px",
              padding: 0,
              margin: "-1px",
              overflow: "hidden",
              clip: "rect(0 0 0 0)",
              whiteSpace: "nowrap",
              border: 0,
            },
            "@media (forced-colors: active)": {
              ".MuiSwitch-track": { border: "1px solid CanvasText" },
              '.Mui-selected, .MuiAutocomplete-option[aria-selected="true"]': { outline: "2px solid Highlight", outlineOffset: "-2px" },
              ".MuiChip-root, .MuiAlert-root, .MuiPaper-root": { border: "1px solid CanvasText" },
            },
            // 0s, not 0.01ms: with 0.01ms WebKit left a fading dialog invisible after it opened.
            "@media (prefers-reduced-motion: reduce)": {
              "*, *::before, *::after": {
                animationDuration: "0.01ms !important",
                animationIterationCount: "1 !important",
                transitionDuration: "0s !important",
                scrollBehavior: "auto !important",
              },
            },
          },
        },
        MuiButtonBase: {
          defaultProps: { disableRipple: true },
          styleOverrides: { root: { "&.Mui-focusVisible": focusRing } },
        },
        MuiButton: {
          defaultProps: { disableElevation: true },
          styleOverrides: {
            root: {
              borderRadius: pxs(r.md),
              minWidth: 0,
              whiteSpace: "nowrap",
              transition: ["background-color", "border-color", "color", "transform"].map((p) => `${p} ${ms(motion.duration.fast)}`).join(", "),
              "@media (hover: hover)": { "&:hover:not(.Mui-disabled)": { transform: "scale(1.04)" } },
              "&:active:not(.Mui-disabled)": { transform: "scale(0.95)" },
              "@media (prefers-reduced-motion: reduce)": {
                "&:hover:not(.Mui-disabled), &:active:not(.Mui-disabled)": { transform: "none" },
              },
              [SM_DOWN]: { minHeight: pxs(tokens.control.touchTarget) },
            },
            sizeSmall: { minHeight: pxs(tokens.control.height.sm), padding: "4px 12px", fontSize: rem(13) },
            sizeMedium: { minHeight: pxs(tokens.control.height.md), padding: "8px 16px" },
            sizeLarge: { minHeight: pxs(tokens.control.height.lg), padding: "10px 20px", fontSize: rem(ty.h4.fontSize) },
            outlined: {
              borderColor: t.border.strong,
              color: t.fg.default,
              ...filled(),
              "&:hover": { backgroundColor: HOVER, borderColor: t.border.control },
            },
            text: { color: t.fg.default, ...filled() },
            colorInherit: { color: "inherit" },
          },
          variants: [
            // Outlined/text in an error colour keep the danger tone instead of the neutral ink above.
            { props: { variant: "outlined", color: "error" }, style: { color: t.status.danger.fg } },
            { props: { variant: "text", color: "error" }, style: { color: t.status.danger.fg } },
          ],
        },
        MuiIconButton: {
          styleOverrides: {
            root: {
              borderRadius: pxs(r.md),
              color: t.fg.muted,
              ...filled(),
              "&:hover": { backgroundColor: HOVER, color: t.fg.default },
              "&.Mui-disabled": { backgroundColor: FILL },
              [SM_DOWN]: { minWidth: pxs(tokens.control.touchTarget), minHeight: pxs(tokens.control.touchTarget) },
            },
            colorInherit: { color: "inherit", "&:hover": { color: "inherit" } },
            // An icon alone (send) is a control shape: the 3:1 tone, not the fill.
            colorPrimary: { color: brand.control, "&:hover": { color: brand.control } },
            colorError: { color: t.status.danger.fg, "&:hover": { color: t.status.danger.fg } },
            // A minimum, not a fixed size: the 1.5rem icon grows with the text size.
            sizeSmall: { minWidth: pxs(32), minHeight: pxs(32), padding: 0 },
            sizeMedium: { minWidth: pxs(40), minHeight: pxs(40), padding: 0 },
            sizeLarge: { minWidth: pxs(48), minHeight: pxs(48), padding: 0 },
          },
        },
        MuiToggleButton: {
          styleOverrides: {
            root: {
              textTransform: "none",
              borderColor: t.border.strong,
              color: t.fg.muted,
              minHeight: pxs(tokens.control.height.sm),
              padding: "4px 12px",
              ...filled("&:hover:not(.Mui-selected)"),
              "&.Mui-selected": { backgroundColor: t.bg.selected, color: t.fg.default, ...selectedMark },
              "&.Mui-selected:hover": { backgroundColor: t.bg.selected },
              [SM_DOWN]: { minHeight: pxs(tokens.control.touchTarget) },
            },
            // Header controls share one 40px baseline.
            sizeSmall: { minHeight: pxs(tokens.control.height.md), minWidth: pxs(tokens.control.height.md) },
          },
        },
        MuiTextField: { defaultProps: { variant: "outlined" } },
        MuiFormControl: { defaultProps: { variant: "outlined" } },
        MuiSelect: { defaultProps: { variant: "outlined" } },
        MuiOutlinedInput: {
          styleOverrides: {
            root: {
              borderRadius: pxs(r.md),
              backgroundColor: t.bg.surface,
              "& .MuiOutlinedInput-notchedOutline": { borderColor: t.border.control },
              "&:hover .MuiOutlinedInput-notchedOutline": { borderColor: t.fg.muted },
              "&.Mui-focused .MuiOutlinedInput-notchedOutline": { borderColor: brand.focus, borderWidth: "2px" },
              "&.Mui-error .MuiOutlinedInput-notchedOutline": { borderColor: t.status.danger.fg },
              "&.Mui-disabled": { backgroundColor: t.bg.subtle },
              "&.Mui-disabled .MuiOutlinedInput-notchedOutline": { borderColor: t.border.default },
            },
            // Small and medium fields are both 40px (44px below 600px), so header controls share a baseline.
            input: ({ ownerState }) => ({ padding: `${FIELD_PAD_BLOCK} ${ownerState.size === "small" ? "10px" : "12px"}` }),
            multiline: { padding: 0 },
          },
        },
        MuiInputLabel: {
          styleOverrides: {
            root: ({ ownerState }) => ({
              color: t.fg.muted,
              "&.Mui-focused": { color: accentText },
              "&.Mui-error": { color: t.status.danger.fg },
              ...(ownerState.variant === "outlined" && !ownerState.shrink && { transform: `translate(14px, ${FIELD_PAD_BLOCK}) scale(1)` }),
            }),
          },
        },
        MuiFormHelperText: {
          styleOverrides: {
            root: {
              marginLeft: 0,
              color: t.fg.muted,
              "&.Mui-error": { color: t.status.danger.fg },
              "&.Mui-disabled": { color: t.fg.subtle },
            },
          },
        },
        MuiFormLabel: { styleOverrides: { asterisk: { color: t.status.danger.fg } } },
        MuiCheckbox: {
          styleOverrides: {
            root: {
              color: t.border.control,
              padding: pxs((tokens.control.height.md - 24) / 2),
              borderRadius: pxs(r.md),
              "&.Mui-checked, &.MuiCheckbox-indeterminate": { color: brand.control },
              [SM_DOWN]: { padding: pxs((tokens.control.touchTarget - 24) / 2) },
            },
          },
        },
        MuiRadio: {
          styleOverrides: {
            root: {
              color: t.border.control,
              padding: pxs((tokens.control.height.md - 24) / 2),
              "&.Mui-checked": { color: brand.control },
              [SM_DOWN]: { padding: pxs((tokens.control.touchTarget - 24) / 2) },
            },
          },
        },
        MuiSwitch: {
          styleOverrides: {
            // Below 600px the root (it clips the input, so it is the tap area) grows to 44px; the track keeps its
            // 42x22 size and the thumb its 1px inset.
            root: { padding: "8px", [SM_DOWN]: { width: "64px", height: "44px", padding: "11px" } },
            sizeSmall: { padding: "4px" },
            track: { backgroundColor: t.border.control, opacity: 1, borderRadius: pxs(r.pill) },
            thumb: { boxShadow: t.shadow.sm },
            switchBase: {
              // The thumb keeps ≥ 3:1 against its track.
              color: isLight ? t.bg.surface : t.fg.default,
              [SM_DOWN]: { padding: "12px" },
              "&.Mui-checked + .MuiSwitch-track": { backgroundColor: brand.control, opacity: 1 },
              "&.Mui-checked .MuiSwitch-thumb": { color: brand.contrastText },
              "&.Mui-disabled + .MuiSwitch-track": { opacity: 0.4 },
              // The switch root clips the round button's ring; the ring goes on the track instead.
              "&&.Mui-focusVisible": { outline: "none" },
              "&.Mui-focusVisible + .MuiSwitch-track": focusRing,
            },
          },
        },
        MuiChip: {
          styleOverrides: {
            root: { borderRadius: pxs(r.sm), fontWeight: 500, fontSize: rem(12), "&:focus-visible": focusRing },
            // Height follows the content (the label wraps at 200 % text) with the size's minimum.
            sizeSmall: { height: "fit-content", minHeight: pxs(24) },
            sizeMedium: { height: "fit-content", minHeight: pxs(32), fontSize: rem(13) },
            outlined: {
              borderColor: t.border.strong,
              ...filled("&.MuiChip-clickable:hover"),
              "&.Mui-focusVisible": { backgroundColor: HOVER },
            },
          },
          variants: [{ props: { variant: "filled", color: "default" }, style: { backgroundColor: t.bg.hover, color: t.fg.default } }],
        },
        // MUI 9's Typography only knows color="textSecondary"; "text.secondary" would render without a colour.
        MuiTypography: {
          variants: (["primary", "secondary", "disabled"] as const).map((k) => ({
            props: { color: `text.${k}` },
            style: { color: t.fg[k === "primary" ? "default" : k === "secondary" ? "muted" : "disabled"] },
          })),
        },
        MuiTooltip: {
          defaultProps: { arrow: false, enterDelay: 400 },
          styleOverrides: {
            tooltip: { backgroundColor: t.bg.inverse, color: t.fg.onInverse, ...typeVariant(ty.caption), borderRadius: pxs(r.sm), padding: "6px 8px" },
          },
        },
        MuiPaper: {
          defaultProps: { elevation: 0 },
          styleOverrides: {
            root: { backgroundImage: "none", ...surfaceVars("paper") },
            // No dividing lines: cards separate by fill and spacing.
            outlined: { border: "none" },
            rounded: { borderRadius: pxs(r.lg) },
          },
        },
        MuiCard: { styleOverrides: { root: { borderRadius: pxs(r.lg) } } },
        MuiCardContent: { styleOverrides: { root: { padding: "16px", "&:last-child": { paddingBottom: "16px" } } } },
        MuiAppBar: { defaultProps: { elevation: 0, color: "inherit" } },
        MuiToolbar: {
          styleOverrides: { root: { minHeight: pxs(tokens.nav.topbarHeight), "@media (min-width:600px)": { minHeight: pxs(tokens.nav.topbarHeight) } } },
        },
        MuiDrawer: { styleOverrides: { paper: { backgroundColor: t.bg.surface } } },
        MuiDialog: {
          defaultProps: { scroll: "paper" },
          styleOverrides: {
            paper: {
              borderRadius: pxs(r.xl),
              backgroundColor: t.bg.raised,
              ...surfaceVars("raised"),
              boxShadow: t.shadow.lg,
              border: isLight ? "none" : `1px solid ${t.border.default}`,
            },
            // Form dialogs (fullWidth) become full screen on phones; confirmations stay centred.
            paperFullWidth: {
              [SM_DOWN]: {
                margin: 0,
                width: "100%",
                maxWidth: "100%",
                height: "100%",
                maxHeight: "100%",
                borderRadius: 0,
                border: "none",
                paddingTop: "env(safe-area-inset-top)",
                paddingLeft: "env(safe-area-inset-left)",
                paddingRight: "env(safe-area-inset-right)",
              },
            },
            paperFullScreen: {
              borderRadius: 0,
              paddingTop: "env(safe-area-inset-top)",
              paddingBottom: "env(safe-area-inset-bottom)",
              paddingLeft: "env(safe-area-inset-left)",
              paddingRight: "env(safe-area-inset-right)",
            },
            // Follows the visual viewport: when the keyboard opens the dialog shrinks above it.
            container: { height: "var(--ph-vh, 100%)", marginTop: "var(--ph-vv-top, 0px)" },
          },
        },
        MuiBackdrop: { styleOverrides: { root: { "&:not(.MuiBackdrop-invisible)": { backgroundColor: t.bg.overlay } } } },
        MuiDialogTitle: { styleOverrides: { root: { ...typeVariant(ty.h4), padding: "20px 24px 8px" } } },
        MuiDialogContent: { styleOverrides: { root: { padding: "8px 24px" } } },
        MuiDialogActions: {
          styleOverrides: {
            root: {
              padding: "16px 24px 20px",
              gap: "8px",
              flexWrap: "wrap",
              "& > :not(style) ~ :not(style)": { marginLeft: 0 },
              // Cancel on the left, the confirming action on the right; a lone button stays right.
              "& > :first-of-type:not(:only-child)": { marginRight: "auto" },
              // Full screen on phones: the action bar stays above the keyboard and the home bar. The 1px line
              // on top is the one approved dividing line.
              [SM_DOWN]: {
                position: "sticky",
                bottom: 0,
                zIndex: 1,
                backgroundColor: t.bg.raised,
                borderTop: `1px solid ${t.border.default}`,
                paddingBottom: "calc(20px + env(safe-area-inset-bottom))",
              },
            },
          },
        },
        MuiPopover: {
          styleOverrides: {
            paper: {
              borderRadius: pxs(r.lg),
              backgroundColor: t.bg.raised,
              ...surfaceVars("raised"),
              border: `1px solid ${t.border.default}`,
              boxShadow: t.shadow.lg,
            },
          },
        },
        MuiMenu: { styleOverrides: { paper: { borderRadius: pxs(r.lg), minWidth: "180px" }, list: { padding: "4px" } } },
        MuiMenuItem: {
          styleOverrides: {
            root: {
              borderRadius: pxs(r.md),
              minHeight: pxs(36),
              ...typeVariant(ty.body),
              "&.Mui-selected": { backgroundColor: selectedBg, color: accentText, ...selectedMark },
              "&.Mui-selected:hover": { backgroundColor: selectedBg },
              "&&.Mui-focusVisible": insetFocusRing,
              [SM_DOWN]: { minHeight: pxs(tokens.control.touchTarget) },
            },
          },
        },
        MuiListItemButton: {
          styleOverrides: {
            root: {
              borderRadius: pxs(r.md),
              ...filled(),
              backgroundColor: ROW,
              "@media (hover: none)": { "&:hover": { backgroundColor: ROW } },
              "&.Mui-selected": { backgroundColor: selectedBg, ...selectedMark },
              "&.Mui-selected:hover": { backgroundColor: selectedBg },
              "&&.Mui-focusVisible": insetFocusRing,
            },
          },
        },
        MuiListItemIcon: { styleOverrides: { root: { minWidth: pxs(36), color: "inherit" } } },
        MuiListItemText: {
          styleOverrides: {
            primary: typeVariant(ty.bodyStrong),
            secondary: { ...typeVariant(ty.small), color: t.fg.muted },
          },
        },
        MuiListSubheader: {
          styleOverrides: {
            root: { ...typeVariant(ty.overline), textTransform: "uppercase", color: t.fg.muted, backgroundColor: "transparent", lineHeight: "32px" },
          },
        },
        MuiTabs: { styleOverrides: { root: { minHeight: pxs(40) }, indicator: { height: "2px", backgroundColor: brand.text } } },
        MuiTab: {
          styleOverrides: {
            root: {
              textTransform: "none",
              minHeight: pxs(40),
              minWidth: 0,
              padding: "8px 12px",
              overflowWrap: "anywhere",
              ...typeVariant(ty.bodyStrong),
              color: t.fg.muted,
              ...filled("&:hover:not(.Mui-selected)"),
              "&.Mui-selected": { color: brand.text, backgroundColor: ROW },
              "&&.Mui-focusVisible": insetFocusRing,
              [SM_DOWN]: { minHeight: pxs(tokens.control.touchTarget) },
            },
          },
        },
        MuiTableContainer: { styleOverrides: { root: { overflowX: "auto", scrollPaddingInline: "8px" } } },
        MuiTableCell: {
          styleOverrides: {
            // Tables keep their row lines: the only place lines remain.
            root: {
              borderBottom: `1px solid ${t.border.default}`,
              padding: `12px ${tokens.control.cellPaddingX}px`,
              "& .MuiButtonBase-root.Mui-focusVisible": insetFocusRing,
            },
            body: { height: pxs(tokens.control.row), paddingTop: pxs(6), paddingBottom: pxs(6) },
            head: { ...typeVariant(ty.caption), fontWeight: 600, color: t.fg.muted, backgroundColor: t.bg.subtle, whiteSpace: "nowrap" },
            paddingCheckbox: { padding: "0 4px" },
          },
        },
        MuiTableRow: {
          styleOverrides: {
            root: {
              "&.MuiTableRow-hover:hover": { backgroundColor: t.bg.hover },
              "&.Mui-selected, &.Mui-selected:hover": { backgroundColor: t.bg.selected },
              "&.Mui-selected > .MuiTableCell-root": { boxShadow: rowEdge() },
              "&.Mui-selected > .MuiTableCell-root:first-of-type": { boxShadow: rowEdge("1px") },
              "&.Mui-selected > .MuiTableCell-root:last-of-type": { boxShadow: rowEdge("-1px") },
              "&.Mui-selected > .MuiTableCell-root:only-of-type": { boxShadow: rowEdge("1px", "-1px") },
            },
          },
        },
        MuiTablePagination: {
          styleOverrides: {
            root: { "& .MuiButtonBase-root.Mui-focusVisible, & *:focus-visible": insetFocusRing },
            toolbar: { flexWrap: "wrap", justifyContent: "flex-end" },
            spacer: { flex: "1 1 0" },
          },
        },
        MuiAlert: {
          styleOverrides: {
            root: {
              borderRadius: pxs(r.lg),
              ...typeVariant(ty.body),
              alignItems: "flex-start",
              flexWrap: "wrap",
              ...ownSurfaceVars,
              variants: (
                [
                  ["success", "success"],
                  ["warning", "warning"],
                  ["error", "danger"],
                  ["info", "info"],
                ] as const
              ).map(([severity, tone]) => ({
                props: { variant: "standard", colorSeverity: severity },
                style: { backgroundColor: t.status[tone].bg, color: t.status[tone].fg },
              })),
            },
            // The message wraps instead of becoming an unfocusable scrolling area.
            message: { overflow: "visible", minWidth: 0, flex: "1 1 min(16em, 100% - 2.5rem)", overflowWrap: "break-word" },
            action: { marginLeft: "auto" },
            icon: { color: "inherit !important", opacity: 1 },
          },
        },
        MuiAlertTitle: { styleOverrides: { root: { ...typeVariant(ty.bodyStrong), fontWeight: 600, marginBottom: "2px" } } },
        MuiSnackbarContent: {
          styleOverrides: {
            root: { backgroundColor: t.bg.inverse, ...ownSurfaceVars, color: t.fg.onInverse, borderRadius: pxs(r.lg), ...typeVariant(ty.body) },
          },
        },
        MuiBadge: {
          styleOverrides: {
            badge: { fontWeight: 600, fontSize: rem(11), minWidth: pxs(18), height: pxs(18), padding: "0 5px" },
            dot: { minWidth: pxs(8), height: pxs(8), padding: "0px", borderRadius: "50%" },
          },
        },
        MuiAvatar: {
          styleOverrides: {
            // In rem, like the initials, so "MS" stays inside the circle at 200 % text.
            root: { width: rem(32), height: rem(32), fontSize: rem(13), fontWeight: 600 },
            colorDefault: { backgroundColor: t.bg.selected, color: t.fg.default },
          },
        },
        MuiLink: {
          defaultProps: { underline: "always" },
          styleOverrides: { root: { color: accentText, textDecorationColor: alpha(accentText, 0.5), textUnderlineOffset: "2px" } },
        },
        MuiSkeleton: { styleOverrides: { root: { backgroundColor: t.bg.hover } } },
        MuiDivider: {
          styleOverrides: { root: { borderColor: "transparent", "&::before, &::after": { borderColor: "transparent" } } },
        },
        MuiLinearProgress: { styleOverrides: { root: { borderRadius: pxs(r.pill), height: "6px", backgroundColor: t.bg.hover } } },
        MuiAccordion: {
          defaultProps: { disableGutters: true, elevation: 0 },
          styleOverrides: { root: { border: "none", "&::before": { display: "none" } } },
        },
        MuiAutocomplete: {
          // Small is the 40px field (44px below 600px), like the text fields.
          defaultProps: { size: "small" },
          styleOverrides: {
            inputRoot: { minHeight: "var(--ph-field-h)" },
            clearIndicator: { minWidth: 0, minHeight: 0 },
            popupIndicator: { minWidth: 0, minHeight: 0 },
            paper: { borderRadius: pxs(r.lg) },
            option: { minHeight: pxs(36), '&[aria-selected="true"]': selectedMark },
          },
        },
      },
    },
    language.toLowerCase().startsWith("pt") ? ptBR : enUS,
  );
}
