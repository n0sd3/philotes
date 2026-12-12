import { TextField } from "@mui/material";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderPage } from "../test/utils";
import { BaseModal } from "./BaseModal";

describe("BaseModal", () => {
  it("is named by its title and submits as a form", async () => {
    const onSubmit = vi.fn();
    renderPage(
      <BaseModal open title="New group" onSubmit={onSubmit} onClose={() => undefined}>
        <TextField label="Name" />
      </BaseModal>,
    );
    expect(screen.getByRole("dialog", { name: "New group" })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Name"), "Family{Enter}");
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("asks before discarding unsaved changes", async () => {
    const onClose = vi.fn();
    renderPage(
      <BaseModal open dirty title="Edit" onSubmit={() => undefined} onClose={onClose}>
        text
      </BaseModal>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole("button", { name: "Close" }));
    await userEvent.click(await screen.findByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not close while loading", async () => {
    const onClose = vi.fn();
    renderPage(
      <BaseModal open loading title="Saving" onConfirm={() => undefined} onClose={onClose}>
        text
      </BaseModal>,
    );
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
