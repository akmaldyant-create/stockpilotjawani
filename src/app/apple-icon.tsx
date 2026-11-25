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
          background: "#0F172A",
          borderRadius: 38,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <svg width="148" height="148" viewBox="0 0 256 256" xmlns="http://www.w3.org/2000/svg">
          <g fill="#ffffff">
            <path d="M 56 32 L 119 32 L 119 72 L 34 72 L 34 54 Q 34 32 56 32 Z" />
            <path d="M 137 32 L 200 32 Q 222 32 222 54 L 222 72 L 137 72 Z" />
            <path
              fillRule="evenodd"
              d="M 34 86 L 222 86 L 222 200 Q 222 224 198 224 L 58 224 Q 34 224 34 200 Z M 102 108 L 168 108 L 168 128 L 110 128 L 110 144 L 154 144 Q 170 144 170 160 L 170 186 Q 170 202 154 202 L 88 202 L 88 182 L 146 182 L 146 164 L 102 164 Q 86 164 86 148 L 86 124 Q 86 108 102 108 Z"
            />
          </g>
        </svg>
      </div>
    ),
    { ...size }
  );
}
