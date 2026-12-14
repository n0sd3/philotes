# Philotes design system

How every screen of Philotes looks and behaves. The values live in `web/src/theme/tokens.json`; the MUI theme
that applies them is `web/src/theme/createTheme.ts`. A new screen is built from the pieces described here, never
from a blank `sx`.

## Principles

- Calm and dense enough for daily use by one person: neutral surfaces, one brand colour, text that is never cut.
- Areas separate by fill and spacing, never by dividing lines.
- The same screen works on a phone (393x852) and a desktop window (1200x720). The 720 px height counts too:
  dialogs, headers and bars must leave room for content.
- Light and dark modes are equal citizens; the owner picks light, dark or system in Settings.

## Tokens

All values come from `tokens.json`. In code, use theme values (`palette.*`, `theme.spacing(n)`, `typography`
variants) or the tokens file; a value outside the scale needs a comment saying why.

### Colour

| Role | Light | Dark | Use |
|---|---|---|---|
| `bg.canvas` | `#f3f1ec` with a dotted pattern | `#111111` | page background (`background.default`) |
| `bg.surface` | `#ffffff` | `#1c1b19` | cards, lists (`background.paper`) |
| `bg.raised` | `#ffffff` | `#252421` | dialogs, menus, popovers |
| `bg.subtle` / `hover` / `selected` | greys one step apart | | control fills, hover, selected rows |
| `fg.default` / `muted` | near black / grey | near white / grey | primary and secondary text |
| `status.*` | success, warning, danger, info | | alerts and status text only |

**Brand.** One fixed colour, `#2c5fa8`. `theme/brand.ts` derives from it, per mode, the fill (`primary.main`),
its hover and pressed tones, `brand.text` (the brand as text), `brand.focus` (focus ring) and `brand.tint`
(selected fill). The derivation keeps the hue and moves lightness until:

- text on the brand fill reaches 4.5:1;
- `brand.text` reaches 4.5:1 on canvas, surface and subtle, and on the tint;
- the focus ring reaches 3:1 on every surface;
- `brand.control` (the brand as a control shape: a checked checkbox or radio, a checked switch track, an
  icon-only primary button such as send) reaches 3:1 on canvas, surface, subtle and raised. In light mode it is
  the fill itself; in dark mode the fill is too dark for the dark surfaces, so it is lighter.

Use `brand.text` (not `primary.main`) when the brand colours text or a link, and `brand.control` (not
`primary.main`) when the brand alone draws a control. Dark mode desaturates the brand by
20 % first. `theme/theme.test.ts` checks these contrasts in both modes.

**Controls on surfaces.** Buttons, icon buttons, fields and rows take their fill from three CSS variables
(`--ph-control-fill`, `--ph-control-hover`, `--ph-row-fill`) that each surface sets: the page, paper, and raised
surfaces. A control is always one step above the surface that holds it, so it never needs a border.

**Selected.** A selected item is bold with a 1 px inset outline in the brand text colour (and, in lists, the
tint fill). Colour alone never marks a state.

### Type

Inter Variable, self-hosted (`web/public/fonts/inter/`, SIL OFL 1.1), with the system UI stack as fallback.

| Variant | Size / line | Weight | Role |
|---|---|---|---|
| `h1` | 28 / 36 | 600 | rarely used; the page h1 is usually hidden (see Title) |
| `h2` | 22 / 30 | 600 | visible page title (person name, greeting), sign-in title |
| `h3` | 18 / 26 | 600 | dialog title |
| `h4` | 16 / 24 | 600 | small dialog title, card heading |
| `h5`, `h6`, `subtitle1` | 14 / 20 | 600 | section heading inside a page or card |
| `subtitle2` | 13 / 18 | 600 | group label above a list (month, category) |
| `body1` | 16 / 24 | 400 | main text, list primary text |
| `body2` | 13 / 18 | 400 | secondary text, descriptions |
| `button` | 14 / 20 | 500 | buttons, no uppercase |
| `caption` | 12 / 16 | 400 | metadata, calendar cells |
| `overline` | 11 / 16 | 600 | list subheaders |

A literal `fontSize` in a component is a sign of the wrong variant. Secondary text uses
`color="text.secondary"`; the theme makes this prop work on every variant.

### Space, radius, size

- Spacing unit 8 px: `theme.spacing(n)`; `p: 2` is 16 px. The scale is 4, 8, 12, 16, 20, 24, 32, 40, 48, 64.
- Radii: `sm` 6 (small marks), `md` 8 (controls, rows), `lg` 12 (cards), `xl` 16 (dialogs), `pill`.
- Controls: fields and medium buttons 40 px high (2.5rem, so they follow the browser's text size); 44 px below
  600 px, where every touch target is at least 44x44 (the theme also grows checkboxes, radios and switches; a
  `Fab` sets it in its own `sx`). Row actions (`RowActionIconButton`) are 44x44 everywhere.
- Motion: 120 / 180 / 280 ms. With reduced motion, transitions are off.

### Units in `sx`

In `sx`, a bare number is not always pixels: padding, margin and gap multiply the spacing unit, `borderRadius`
multiplies the theme radius, and a width or height of 1 or less becomes a percentage. Write `"12px"` or
`px(12)` (`theme/px.ts`) where pixels are meant. `src/sxNumericUnits.test.ts` enforces this.

## Page anatomy

```
MainContainer            the scroll owner of the page
  MainHeader             title block on the left, controls on the right, wrapping
    Title                the page h1 (hidden unless keepVisible)
    MainHeaderButtons    search, filters, outlined buttons, primary contained button last
  content                lists in Paper, cards, EmptyState / ErrorState / LoadingState
```

- `PageHeader` composes the three for the common case (title, optional subtitle, actions).
- The page title is visually hidden: the navigation already says where the owner is. Pages whose title is their
  subject show it (`keepVisible`): a person's page, the home greeting.
- Header controls keep this order: search, filters, outlined buttons, the primary contained button last. With
  `searchFirst` the search grows and, below 600 px, takes a line of its own.
- Fields are full width in forms and dialogs. Long names wrap (`overflowWrap: "anywhere"`); an ellipsis may not
  cut a label that matters.
- A list is a `Paper` holding a `List`; rows separate by spacing and hover fill. Row actions are
  `RowActionIconButton`s in a flex row after the text, never absolutely positioned over it.
- `MainContainer` scrolls; nothing hides overflow to look tidy. Only a table or chart may scroll sideways.
- No dividing lines: no `divider` props, no borders in the divider colour, no grey hairlines, no border with a
  width and a style drawn by hand (in `sx`, a `style` prop or a `styled()` template). Only the approved lines
  below exist; `src/noDividerBorders.test.ts` lists each one with its reason and fails on any other.
  Control edges (outlined buttons, toggles, chips, fields) are not lines: they only set `borderColor`.

### Approved lines

| Line | Where | Why |
|---|---|---|
| Month grid of the calendar | `features/dates/CalendarGrid.tsx` | the lines are the grid's structure |
| Table row lines | `MuiTableCell` in the theme | rows of a dense table need them to be followed across |
| Top edge of the action bar of a full-screen dialog | `MuiDialogActions`, below 600 px | the bar is fixed over scrolling content |
| Outline of popovers and menus | `MuiPopover` | they float over any surface, sometimes one of the same fill |
| Outline of dark-mode dialogs | `MuiDialog` | shadows barely show on dark |
| Forced-colors edges (switch track, chips, alerts, papers) | `MuiCssBaseline` | in forced-colors mode fills disappear and only edges remain |
- Selectors on MUI classes must name classes that the installed MUI generates (`src/muiClassSelectors.test.ts`).

## Dialogs

Every dialog is `BaseModal`; `FormDialog` (a form) and `ConfirmDialog` (a question) are built on it.

- Header: an optional icon tile in the brand fill, the title (`h3`, it names the dialog), a close button.
- Body: scrolls; fields stacked with 16 px gaps.
- Action bar: Cancel (outlined) on the left, the confirming action (contained, red when destructive) on the
  right. Enter submits a form dialog.
- `loading`: nothing closes, the confirming button shows progress.
- `dirty`: closing (Cancel, close button, Escape, backdrop) asks "Discard changes?" first.
- Form dialogs are full screen below 600 px, with the action bar fixed at the bottom above the keyboard and the
  safe area; that bar's top edge is one of the approved lines. Confirmations stay small and centred.
- Login dialog of a bridge connection (`features/connections/LoginDialog`): one `BaseModal`, `xs`, whose body follows
  the bridge's current step: flows as a list of buttons on the hover fill (no lines), typed fields or one cookie
  field (the Continue button submits; the field masks what was pasted and the helper names only the cookies found),
  a QR on a white ground (as in the pairing dialog) that is replaced when a new one arrives, a large code, a
  spinner, a check mark, or an error alert with "Try again". The risk warning of unofficial clients sits under the flows.
- A dialog always uses the page theme, even when a control of the dark top bar opens it (none does today):
  render it outside the bar's nested theme.

## Navigation

`web/src/app/navigation.tsx` holds `NAV_ITEMS`, the single list of pages: each item has `to`, `labelKey`, `icon`
and `shows` (the surfaces where it is a direct link). A feature adds its page there.

- **Top bar**, always dark in both modes: product name, global search, notifications, account menu. The menus
  and popovers it opens (More, account, notifications, search suggestions) are dark too, in both modes: they
  belong to the bar and use its dark tokens. Menus opened from the page follow the page.
- **1100 px and wider** (`TOPBAR_WIDE`): the top bar holds the links marked `topbar` (Home, Conversations,
  E-mail, People, Calendar, Reminders, Journal) and a "More" menu with the rest (Notes, Files, Photos, Groups, Connections, Duplicates,
  Import and export, Trash, Settings).
- **900 to 1099 px:** the items marked `wideOnly` (E-mail, Reminders, Journal) move into "More", so the bar shows
  Home, Conversations, People and Calendar. The unread badge of E-mail shows only on the link, so there it is
  visible only inside "More". The global search keeps at least 160 px whenever the links are shown;
  the links give way first (fewer below 1100 px, labels without icons below 1360 px, `TOPBAR_ICONS`).
- **Below 900 px:** the links leave the top bar. A floating pill at the bottom shows the four items marked
  `pill` (Home, Conversations, People, Calendar) and "More", which opens a full-screen list of every page. The
  pill hides inside an open conversation (`/conversations/:id`), where it would cover the composer.
- `useNavSurface()` decides the surface; both switch at the same breakpoint.
- The app root follows the visual viewport (`--ph-vh`, `--ph-vv-top`, set from `window.visualViewport`), so the
  shell and dialogs shrink above the phone keyboard. Safe-area insets are respected at the top bar, the pill and
  full-screen dialogs.

## Mail

`features/mail`, route `/email`. A three-pane page (folders 220 px, list 360 px, reader) built like Conversations:
each pane is a `MainContainer`, separated by fill. Between 900 and 1199 px the folders become a drawer opened from the
list header; below 900 px one pane shows at a time (list, or the reader with a back button) with a Write button
floating above the pill. The selected row is `ListItemButton selected`; several selected messages replace the list
header with a toolbar of `RowActionIconButton`s.

- **Message reader frame.** The HTML body of a message sits in a sandboxed `iframe` that is **always white paper with
  dark text, in dark mode too**. E-mail is written for a light page (dark text, images with white backgrounds), so
  recolouring it breaks it. This is the one fixed-colour exception outside the image generators: its hex values live
  in `features/mail/frameDocument.ts`, inside the frame's own style sheet, never in `sx`. A message without HTML is
  plain text on the page's own colours. The frame has no scripts or same-origin, and blocks remote images until the
  owner presses Load images for that message.
- Account dialog: providers as option buttons on the hover fill (as the login flows), the app password in a masked
  field that is never prefilled, and the provider's help under it.

## Calendar

`features/dates` (`/calendar`) shows the owner's dates and reminders together with his iCloud events, from `features/icloud`.

- **Calendar colour.** An iCloud calendar's colour is the owner's own data, like a group's colour: it is only ever a
  6 px dot (`CalendarDot`), never text, a fill or an outline. A calendar without a colour gets `action.disabled`.
  Colour is never the only signal: an event's accessible name carries the title, the time and the calendar's name,
  and the agenda row prints the name.
- **Event line (month grid).** A button in the day cell, after the owner's own items: the dot, the start time of a
  timed event on its first day, and the title (`caption`, `text.primary`), left-aligned on one line: the time never shrinks, the title is cut with an ellipsis
  (`minWidth: 0`) and the full title stays in the accessible name. A multi-day
  event repeats on each day without the time. Dates and reminders stay links; events are buttons that open the event
  dialog.
- **Agenda row (phone).** The dot in the icon slot, the title, and the time range (or "All day") with the calendar's name as
  the secondary line.
- **Event dialog.** `FormDialog` for an editable event, with Delete at the start of the action bar (`startAction`, outlined,
  destructive colour; it asks first). The four date and time fields are two rows of two (start date + time, end date +
  time) at every width. A read-only event is a view with a single Close. A repeating event always says that
  changes apply to every occurrence.

## Apple services (Reminders, Notes, Files, Photos)

`features/apple`, reached through the iCloud bridge (a separate program). Nothing is stored in Philotes; every page shows the
bridge's state first (`AppleGate`): not linked, signed out, expired session, first copy still running, unreachable.

- **Reminder list colour.** An Apple list's colour is the owner's own data, like a calendar's: only the 6 px `CalendarDot`
  next to the list's name in the "Show" select, never text, a fill or an outline.
- **Source tabs (Reminders page).** When a bridge is linked, a first `Tabs` row offers "Philotes" and "Apple Reminders"
  (`?source=apple`). The two never mix. Without a link there are no tabs and the page is unchanged. "New reminder" in the header
  acts on the visible source.
- **Apple reminder row.** Complete or Reopen first, then the title (struck through when done, "Overdue" chip), the secondary line
  (due date, list, repeat, priority as "!" marks with an accessible name, flag, first line of the notes), then Edit and Delete.
  A subtask sits indented under its parent and has no actions. Completing is shown at once and can be undone from the snackbar.
- **Notes layout.** `/notes` follows Mail: from 900 px the list (360 px) and the reader side by side; below 900 px the list, then
  the reader as the whole page with a Back button. The list header holds search, the folder select and "New note". The note's
  body is the sanitised HTML in the mail module's sandboxed frame (white paper in both modes, as e-mail); long content scrolls
  inside the page, never sideways. Locked, shared and trashed notes are read only and the reader says why.
- **Files (`/files`, iCloud Drive).** The view and the open folder are in the address (`?view=recents|trash`, `?folder=`), so Back
  walks the folders. Header: `Tabs` (iCloud Drive, Recents, Deleted: the short word keeps three tabs inside 393 px; the long "Recently Deleted" stays in the empty state and the list's name), then "New folder" (outlined) and "Upload"
  (contained, last), both disabled until the folder's listing has loaded and outside a live session, with the reason in a
  caption. The root and Recently Deleted always carry Philotes' own words, never the bridge's. Breadcrumb: `Breadcrumbs`, the
  last step plain text; on a phone it collapses to "…" and the last two steps. Rows are a `List` in a `Paper`: icon by
  extension, the name wrapping (never cut), a caption (date and size; "Deleted for good on…" in Recently Deleted), then
  `RowActionIconButton`s by view:

  | View | Row actions |
  |---|---|
  | iCloud Drive, folder | Open (the row), Rename, Move, Move to Recently Deleted |
  | iCloud Drive, file | Download, Rename, Move, Move to Recently Deleted |
  | Recents | Download |
  | Recently Deleted | Restore |

  Outside a live session only opening a folder remains. Below 600 px the actions fold into one "More actions" menu. While an
  action of a row runs, every action of that row is disabled and other rows stay usable. Moving to Recently Deleted asks first
  (`ConfirmDialog`, destructive); restore does not. The move dialog is a `BaseModal` with a folder picker: folders only,
  loaded as they are opened, "Move here" enabled only for a folder whose listing has arrived and that is not where the item is.
  A conflict, a missing item or an unconfirmed answer closes the form, shows a snackbar and rereads the folder; a taken name,
  a refusal or a busy bridge keeps the form open. Upload rows sit above the list: name, a determinate `LinearProgress` and
  Cancel while bytes go out; once the last byte has left the row says "Saving to iCloud…" and Cancel goes away.
- **Photos (`/photos`, read only).** A "Show" select (Library, Favorites, Videos, Screenshots with counts, then the albums). A
  grid of square tiles (`aspect-ratio: 1`, `object-fit: cover`; 3 columns on a phone, about 180 px tiles from 1200 px) grouped
  under `subtitle2` month headings (an album has none; "Unknown date" last). Thumbnails load lazily; one that fails shows a
  neutral tile with an icon. Videos show a play icon and their length, favourites a heart. More loads on reaching the end,
  with "Load more" as the fallback. The viewer is a full-screen `Dialog` (the one raw `Dialog`: it shows a picture), the open
  photo in the address (`?photo=`, Back closes it), Previous and Next (buttons, arrow keys, swipe), Close (Escape) and
  Download original. A video is never played: its still, its length and "Download video". Without a live session the viewer
  shows the medium thumbnail, then the small one the grid already has, and the broken-image mark only when even that fails; Download is disabled with the reason. Closing the viewer replaces the address, so Back never reopens it. A name that comes from iCloud is drawn without bidirectional and control characters (one helper, `displayName`); the real name is what the server receives.
- **Bytes.** A byte route (thumbnail, full image, download) is only ever an `<img src>` or an `<a download>`, both plain GETs with
  the session cookie. An upload is an `XMLHttpRequest` with the file as its body. The page never reads a file or an image into
  memory and never makes a blob of one.
- **Sign-in through the bridge.** The explanation (an info `Alert`) is always above the password field. The password and the code
  fields are emptied as the request leaves; the token is never shown back.

## Responsive targets

- Phone 393x852 and desktop 1200x720 are the targets; check 768 for two-column layouts and 1440 as wide.
- Breakpoints: `sm` 600 (phone layout, touch targets, full-screen dialogs), `md` 900 (navigation surface),
  `lg` 1200.
- Fixed widths in `sx` come with `maxWidth: "100%"`; a flex child with long text has `minWidth: 0`.

## States

- **Loading:** `LoadingState` (skeleton rows, announced as "Loading") or `TableRowSkeleton` in tables; an
  action in progress is `loading` on its button or dialog.
- **Empty:** `EmptyState` inside the list or page: a short title, an optional description and action.
- **Failure:** `ErrorState`, with a retry when the data can be fetched again.

## Accessibility

- Every page has one h1 (the Title), sections use h2.
- Focus is always visible: a 2 px ring in `brand.focus`. Inside a container that clips (the bottom pill, the
  top bar links, menus, tabs, tables) the ring goes inside the control (`outlineOffset: -2px`).
- Text contrast 4.5:1, focus ring and control edges 3:1, in both modes; Switch thumbs keep 3:1 against the track.
- Icon-only buttons carry an `aria-label` that names the object ("Edit Ana Example").
- Touch targets are 44x44 below 600 px.
- `prefers-reduced-motion` turns transitions off; forced-colors mode keeps borders and focus visible.
- User-visible text comes from i18next, in pt-BR and en.
