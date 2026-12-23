import React, { useEffect, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';

interface BarcodeSvgProps {
  value: string;
  height?: number;
  width?: number;
  fontSize?: number;
  displayValue?: boolean;
  className?: string;
}

export const BarcodeSvg: React.FC<BarcodeSvgProps> = ({
  value,
  height = 46,
  width = 1.6,
  fontSize = 12,
  displayValue = true,
  className = '',
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [failed, setFailed] = useState(false);
  const trimmed = value.trim();

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || !trimmed) {
      setFailed(false);
      return;
    }
    try {
      JsBarcode(svgEl, trimmed, {
        format: 'CODE128',
        lineColor: '#3B2321',
        background: 'transparent',
        width,
        height,
        displayValue,
        fontSize,
        font: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        textMargin: 4,
        margin: 4,
      });
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [trimmed, height, width, fontSize, displayValue]);

  if (!trimmed) return null;

  return (
    <>
      {failed && (
        <div className="px-3 py-2 rounded-lg bg-[#F1ECE9] border border-dashed border-[#D7CEC9] text-center font-mono text-xs text-[#4D2F2D] break-all">
          {trimmed}
        </div>
      )}
      <svg
        ref={svgRef}
        role="img"
        aria-label={`Barcode ${trimmed}`}
        className={failed ? 'hidden' : `max-w-full h-auto block mx-auto ${className}`}
      />
    </>
  );
};
