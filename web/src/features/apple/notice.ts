export type Notice = { severity: "success" | "info" | "warning" | "error"; text: string; undo?: () => void };
