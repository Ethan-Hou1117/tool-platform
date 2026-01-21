import { EmailProvider } from "./types.js";
import { gmailProvider } from "./gmail.js";

export * from "./types.js";
export { gmailProvider } from "./gmail.js";

const providers: Record<string, EmailProvider> = {
  gmail: gmailProvider,
  // outlook: outlookProvider, // TODO: Add Outlook support
};

export function getProvider(providerId: string): EmailProvider | undefined {
  return providers[providerId];
}

export function getSupportedProviders(): string[] {
  return Object.keys(providers);
}
