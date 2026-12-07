/**
 * What the wheel setup tells a player whose system keeps the browser from the wheel (#280).
 *
 * On Linux a HID device is a /dev/hidraw node that only root may open, out of the box. Chrome then refuses the open with
 * "Failed to open the device." and force feedback over WebHID cannot start (nor can the wheel's rotation be set, so a
 * Driving Force GT keeps its own range and steers far too quick). A udev rule that gives the logged-in user the wheel's
 * nodes fixes it, the way game launchers ship rules for their controllers. The force feedback bridge is no way round:
 * it needs Windows (scripts/ffb-bridge/ffb-bridge.ts).
 */

export type HidPlatform = "windows" | "linux" | "other";

/** The system a user agent string names: Windows, Linux on a desktop (not Android or ChromeOS), or anything else */
export function hidPlatform(userAgent: string): HidPlatform {
  if (/\bWindows\b/.test(userAgent)) return "windows";
  if (/\bLinux\b/.test(userAgent) && !/\bAndroid\b|\bCrOS\b/.test(userAgent)) return "linux";
  return "other";
}

/** Chrome's words when the system refuses to open a HID device the page was granted (the DOMException's message) */
export function isHidOpenRefusal(message: string | null | undefined): boolean {
  return /failed to open the device/i.test(message ?? "");
}

/** Where the rule goes: before 73-seat-late.rules, which turns the uaccess tag into the user's access */
export const UDEV_RULE_FILE = "/etc/udev/rules.d/70-librecorsa-wheel.rules";

/**
 * The terminal lines that give the logged-in user the hidraw nodes of one vendor's devices (a wheel base and its pedals
 * share it) and apply the rule at once. The wheel is unplugged and plugged back in after.
 */
export function udevCommands(vendorId: number): string {
  const vendor = (vendorId & 0xffff).toString(16).padStart(4, "0");
  const rule = `KERNEL=="hidraw*", ATTRS{idVendor}=="${vendor}", MODE="0660", TAG+="uaccess"`;
  return [`echo '${rule}' | sudo tee ${UDEV_RULE_FILE}`, "sudo udevadm control --reload-rules && sudo udevadm trigger"].join("\n");
}
