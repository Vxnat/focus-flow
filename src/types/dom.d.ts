export {};

interface DocumentPictureInPictureOptions {
  width?: number;
  height?: number;
  disallowReturnToOpener?: boolean;
}

interface DocumentPictureInPicture extends EventTarget {
  requestWindow(options?: DocumentPictureInPictureOptions): Promise<Window>;
  readonly window: Window | null;
}

declare global {
  interface HTMLVideoElement {
    captureStream?(frameRate?: number): MediaStream;
    mozCaptureStream?(frameRate?: number): MediaStream;
  }

  interface Window {
    __ffOverlayMounted?: boolean;
    documentPictureInPicture?: DocumentPictureInPicture;
  }

  interface WindowEventMap {
    'yt-navigate-finish': CustomEvent;
    'yt-page-data-updated': CustomEvent;
  }
}

