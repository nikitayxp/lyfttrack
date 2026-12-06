export const DEVICE_FRAME = {
  width: 393,
  height: 852,
  maxHeightVh: 95,
  border: 8,
  gutter: 8,
  radius: 40,
} as const;

export const DEVICE_FRAME_WIDTH = `min(${DEVICE_FRAME.width}px, calc(100% - ${DEVICE_FRAME.gutter * 2}px))`;

export const DEVICE_SCREEN = {
  widthCss: `calc(${DEVICE_FRAME_WIDTH} - ${DEVICE_FRAME.border * 2}px)`,
  height: DEVICE_FRAME.height - DEVICE_FRAME.border * 2,
  maxHeightCss: `calc(var(--app-visible-viewport-height, 100vh) * ${DEVICE_FRAME.maxHeightVh / 100} - ${DEVICE_FRAME.border * 2}px)`,
  radius: DEVICE_FRAME.radius - DEVICE_FRAME.border,
} as const;

export const PHONE_OVERLAY_ATTRIBUTE = 'data-phone-overlay';

type BrowserDevice = {
  userAgent: string;
  userAgentData?: { mobile?: boolean };
};

export function isPhoneBrowser(device: BrowserDevice | undefined): boolean {
  if (!device) {
    return false;
  }

  const { userAgent } = device;
  if (/\b(?:iPad|Tablet)\b/i.test(userAgent)) {
    return false;
  }
  if (/\b(?:iPhone|iPod|Windows Phone)\b/i.test(userAgent)) {
    return true;
  }
  if (/\bAndroid\b/i.test(userAgent)) {
    return device.userAgentData?.mobile ?? /\bMobile\b/i.test(userAgent);
  }

  return device.userAgentData?.mobile === true;
}
