import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import { PersonFormDialog } from "./PersonFormDialog";

const GROUPS = { path: "/groups?limit=200&offset=0", body: { items: [], total: 0 } };

describe("PersonFormDialog", () => {
  it("validates before creating and sends the cleaned input", async () => {
    const fetchMock = mockApi([
      GROUPS,
      { method: "POST", path: "/people", status: 201, body: { id: "01900000-0000-7000-8000-0000000000a1" } },
    ]);
    const onClose = vi.fn();
    renderPage(<PersonFormDialog person={null} onClose={onClose} />);
    const dialog = await screen.findByRole("dialog");
    const user = userEvent.setup();

    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByText("Enter a first name, last name or nickname.")).toBeInTheDocument();

    await user.type(within(dialog).getByRole("textbox", { name: "First name" }), "Ana");
    await user.click(within(dialog).getByRole("button", { name: "Add contact detail" }));
    await user.click(within(dialog).getByRole("button", { name: "Add contact detail" }));
    const values = within(dialog).getAllByRole("textbox", { name: "Value" });
    await user.type(values[0]!, "+1 555 0100");
    await user.type(values[1]!, "+1 555 0101");
    for (const box of within(dialog).getAllByRole("checkbox", { name: "Primary" })) await user.click(box);
    await user.click(within(dialog).getByRole("button", { name: "Add field" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByText("Only one primary per type.")).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);

    await user.click(within(dialog).getAllByRole("checkbox", { name: "Primary" })[1]!);
    await user.type(within(dialog).getByRole("textbox", { name: /Keep in touch/ }), "14");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({
      firstName: "Ana",
      keepInTouchDays: 14,
      contactPoints: [
        { kind: "phone", value: "+1 555 0100", isPrimary: true },
        { kind: "phone", value: "+1 555 0101", isPrimary: false },
      ],
      fields: [],
      groupIds: [],
    });
  });
});
