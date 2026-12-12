// Entry point loaded by the server's connector registry: the default export is the channel driver.
import { createWhatsAppDriver } from "./driver.js";

export default createWhatsAppDriver();
