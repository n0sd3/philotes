import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { renderPage } from "../../test/utils";
import { apiError, routeFetch } from "../icloud/routeFetch";
import { photo, photoCounts } from "./driveFixtures";
import { status } from "./fixtures";
import PhotosPage from "./PhotosPage";

const P1 = photo({ id: "PH-1", takenAt: "2027-03-20T12:00:00.000Z", favorite: true });
const P2 = photo({ id: "PH-2", takenAt: "2027-03-05T12:00:00.000Z" });
const V1 = photo({ id: "VID-1", takenAt: "2027-02-14T12:00:00.000Z", kind: "video", durationMs: 65_000 });
const P4 = photo({ id: "PH-4", takenAt: "2027-02-10T12:00:00.000Z" });
const calls = (m: ReturnType<typeof routeFetch>, url: string) => m.mock.calls.filter(([u]) => String(u) === `/api/v1${url}`).length;
const base = (extra: Parameters<typeof routeFetch>[0] = [], state: Parameters<typeof status>[0] = {}) =>
  routeFetch([
    // The first route that matches answers: a test's own routes go first.
    ...extra,
    { path: "/apple/status", reply: { body: status(state) } },
    { path: "/apple/photos/counts", reply: { body: photoCounts() } },
    { path: "/apple/photos?view=all", reply: { body: { items: [P1, P2, V1], nextCursor: "CUR-2" } } },
    { path: "/apple/photos?view=all&cursor=CUR-2", reply: { body: { items: [P4], nextCursor: null } } },
  ]);
const open = (url = "/photos") => renderPage(<PhotosPage />, "/photos", url);
const tile = (name: RegExp | string) => screen.findByRole("button", { name });

describe("PhotosPage", () => {
  it("groups the library by month, with lazy fixed-box thumbnails, favourite and video marks", async () => {
    base();
    open();
    const first = await tile(/March 20, 2027/);
    expect(first.querySelector("img")).toHaveAttribute("src", "/api/v1/apple/photos/PH-1/thumb?size=s");
    expect(first.querySelector("img")).toHaveAttribute("loading", "lazy");
    expect(within(first).getByRole("img", { name: "Favorite", hidden: true })).toBeInTheDocument();
    // The button's own name carries the marks: the icons inside it are not announced.
    expect(first).toHaveAccessibleName("March 20, 2027, Favorite");
    expect(screen.getByRole("heading", { name: "March 2027" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "February 2027" })).toBeInTheDocument();
    const video = await tile(/February 14, 2027/);
    expect(within(video).getByText("1:05")).toBeInTheDocument();
    expect(video).toHaveAccessibleName("February 14, 2027, Video");
  });

  it("loads the next page on request and keeps the first", async () => {
    const fetchMock = base();
    open();
    await tile(/March 20, 2027/);
    await userEvent.setup().click(screen.getByRole("button", { name: "Load more" }));
    expect(await tile(/February 10, 2027/)).toBeInTheDocument();
    expect(calls(fetchMock, "/apple/photos?view=all&cursor=CUR-2")).toBe(1);
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("lists the views with their counts and the albums, and an album shows its own photos", async () => {
    base([{ path: "/apple/photos/albums/ALB-1", reply: { body: { items: [P2], nextCursor: null } } }]);
    open();
    const user = userEvent.setup();
    await tile(/March 20, 2027/);
    await user.click(screen.getByRole("combobox", { name: "Show" }));
    expect(within(screen.getByRole("listbox")).getAllByRole("option").map((o) => o.textContent)).toEqual(["Library (4)", "Favorites (1)", "Videos (1)", "Screenshots (0)", "Trip (2)"]);
    await user.click(screen.getByRole("option", { name: "Trip (2)" }));
    expect(await tile(/March 5, 2027/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /March 20, 2027/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "March 2027" })).not.toBeInTheDocument();
  });

  it("says each view is empty in its own words", async () => {
    base([{ path: "/apple/photos?view=videos", reply: { body: { items: [], nextCursor: null } } }]);
    open("/photos?view=videos");
    expect(await screen.findByText("No videos")).toBeInTheDocument();
  });

  it("replaces a thumbnail that fails with a neutral tile, never a broken image", async () => {
    base();
    open();
    const first = await tile(/March 20, 2027/);
    fireEvent.error(first.querySelector("img")!);
    expect(first.querySelector("img")).toBeNull();
  });

  it("shows an error with Retry for a failed library", async () => {
    let fail = true;
    base([{ path: "/apple/photos?view=all", reply: () => (fail ? apiError(502, "APPLE_BRIDGE_UNREACHABLE") : { body: { items: [P2], nextCursor: null } }) }]);
    open();
    expect(await screen.findByText("The iCloud bridge does not answer.")).toBeInTheDocument();
    fail = false;
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await tile(/March 5, 2027/)).toBeInTheDocument();
  });

  it("opens the viewer in the address, steps with the buttons and the arrow keys, offers the original, and Back closes it", async () => {
    base();
    const { router } = open();
    const user = userEvent.setup();
    await user.click(await tile(/March 20, 2027/));
    const dialog = await screen.findByRole("dialog");
    expect(router.state.location.search).toBe("?photo=PH-1");
    expect(within(dialog).getByRole("img", { name: /March 20, 2027/ })).toHaveAttribute("src", "/api/v1/apple/photos/PH-1/full");
    expect(within(dialog).getByText("1 of 4")).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Download original" })).toHaveAttribute("href", "/api/v1/apple/photos/PH-1/original");
    expect(within(dialog).getByRole("button", { name: "Previous photo" })).toBeDisabled();
    await user.click(within(dialog).getByRole("button", { name: "Next photo" }));
    await waitFor(() => expect(router.state.location.search).toBe("?photo=PH-2"));
    // The dialog stays: focus is not thrown back on Close at each step.
    expect(await screen.findByText("2 of 4")).toBeInTheDocument();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(router.state.location.search).toBe("?photo=VID-1"));
    await user.keyboard("{ArrowLeft}");
    await waitFor(() => expect(router.state.location.search).toBe("?photo=PH-2"));
    // Stepping replaces the address: one Back leaves the viewer.
    await router.navigate(-1);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("keeps the same dialog and the focus when stepping", async () => {
    base();
    open();
    const user = userEvent.setup();
    await user.click(await tile(/March 20, 2027/));
    const dialog = await screen.findByRole("dialog");
    const next = within(dialog).getByRole("button", { name: "Next photo" });
    await user.click(next);
    await screen.findByText("2 of 4");
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(next).toHaveFocus();
  });

  it("does not reopen the viewer when Back follows closing it", async () => {
    base();
    const { router } = open();
    const user = userEvent.setup();
    await user.click(await tile(/March 20, 2027/));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await router.navigate(-1);
    expect(router.state.location.search).toBe("");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the loaded grid and stops asking when the next page fails", async () => {
    const fetchMock = base([{ path: "/apple/photos?view=all&cursor=CUR-2", reply: apiError(502, "APPLE_BRIDGE_UNREACHABLE") }]);
    open("/photos?photo=PH-4");
    expect(await screen.findByText("The iCloud bridge does not answer.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /March 20, 2027/ })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 100));
    expect(calls(fetchMock, "/apple/photos?view=all&cursor=CUR-2")).toBe(1);
    expect(screen.getAllByText("The iCloud bridge does not answer.")).toHaveLength(1);
  });

  it("falls back to the small thumbnail of the grid, then to the broken-image mark", async () => {
    base([], { state: "away" });
    open("/photos?photo=PH-2");
    const dialog = await screen.findByRole("dialog");
    fireEvent.error(within(dialog).getByRole("img", { name: /March 5, 2027/ }));
    const small = await within(dialog).findByRole("img", { name: /March 5, 2027/ });
    expect(small).toHaveAttribute("src", "/api/v1/apple/photos/PH-2/thumb?size=s");
    fireEvent.error(small);
    await waitFor(() => expect(dialog.querySelector("img")).toBeNull());
    expect(within(dialog).getByRole("img", { name: /March 5, 2027/ })).toBeInTheDocument();
  });

  it("loads the next page when Next is pressed on the last loaded photo", async () => {
    const fetchMock = base();
    open("/photos?photo=VID-1");
    const dialog = await screen.findByRole("dialog");
    await userEvent.setup().click(await within(dialog).findByRole("button", { name: "Next photo" }));
    expect(await screen.findByText("4 of 4")).toBeInTheDocument();
    expect(calls(fetchMock, "/apple/photos?view=all&cursor=CUR-2")).toBe(1);
  });

  it("closes with Escape", async () => {
    base();
    const { router } = open();
    await userEvent.setup().click(await tile(/March 20, 2027/));
    await screen.findByRole("dialog");
    await userEvent.setup().keyboard("{Escape}");
    await waitFor(() => expect(router.state.location.search).toBe(""));
  });

  it("shows a video as its still, with a download and no full image", async () => {
    const fetchMock = base();
    open("/photos?photo=VID-1");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("img", { name: /February 14, 2027/ })).toHaveAttribute("src", "/api/v1/apple/photos/VID-1/thumb?size=m");
    expect(within(dialog).getByRole("link", { name: "Download video" })).toHaveAttribute("href", "/api/v1/apple/photos/VID-1/original");
    expect(within(dialog).getByText("Videos are not played here. Download the video to watch it.")).toBeInTheDocument();
    expect(calls(fetchMock, "/apple/photos/VID-1/full")).toBe(0);
  });

  it("falls back to the medium thumbnail and says so when the full image fails", async () => {
    base();
    open("/photos?photo=PH-2");
    const dialog = await screen.findByRole("dialog");
    fireEvent.error(within(dialog).getByRole("img", { name: /March 5, 2027/ }));
    expect(await within(dialog).findByText("Full size not available here. Download the original.")).toBeInTheDocument();
    expect(within(dialog).getByRole("img", { name: /March 5, 2027/ })).toHaveAttribute("src", "/api/v1/apple/photos/PH-2/thumb?size=m");
  });

  it("outside a live session shows the thumbnail only, and a disabled download that says why", async () => {
    base([], { state: "away" });
    open("/photos?photo=PH-2");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("img", { name: /March 5, 2027/ })).toHaveAttribute("src", "/api/v1/apple/photos/PH-2/thumb?size=m");
    expect(within(dialog).getByRole("button", { name: "Download original" })).toBeDisabled();
    expect(within(dialog).getByText("Downloads, full-size photos and changes need a live Apple session.")).toBeInTheDocument();
  });

  it("closes the viewer of a photo that is not in the view", async () => {
    const { router } = (base(), open("/photos?photo=GONE"));
    await waitFor(() => expect(router.state.location.search).toBe(""));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
