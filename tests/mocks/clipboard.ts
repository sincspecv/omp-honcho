// Test-time stand-in for `@oh-my-pi/pi-coding-agent/utils/clipboard`, which imports
// `@oh-my-pi/pi-natives/clipboard` (Bun-only). The login flow only needs the call to resolve.
export async function copyToClipboard(_text: string): Promise<void> {}
