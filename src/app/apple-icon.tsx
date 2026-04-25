import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          background: "#15803d",
          borderRadius: 38,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <svg width="180" height="180" viewBox="0 0 96 96" xmlns="http://www.w3.org/2000/svg">
          <path
            d="M16 32 L32 32 L32 40 L78 40 L78 80 L16 80 L16 64 L62 64 L62 56 L16 56 Z"
            fill="#ffffff"
          />
          <path
            d="M16 16 L78 16 L92 24 L78 32 L16 32 Z"
            fill="#86efac"
          />
        </svg>
      </div>
    ),
    { ...size }
  );
}
