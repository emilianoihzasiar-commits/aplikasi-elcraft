import React, { useLayoutEffect, useRef } from 'react';

export interface FormattedNumberInputProps {
  value: string | number | null | undefined;
  onValueChange: (rawValue: string) => void;
  allowDecimal?: boolean;
  maxDecimals?: number;
  className?: string;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  id?: string;
  name?: string;
  autoFocus?: boolean;
  title?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
}

/**
 * Formats a raw numeric string (using "." for decimal, e.g. "1000000" or "12500.5")
 * into Indonesian display format (e.g. "1.000.000" or "12.500,5").
 */
export function formatIdNumberString(
  raw: string | number | null | undefined,
  allowDecimal = false
): string {
  if (raw === null || raw === undefined) return '';
  const str = typeof raw === 'number' ? (Number.isFinite(raw) ? String(raw) : '') : String(raw);
  if (!str) return '';

  const trimmed = str.trim();
  if (!trimmed) return '';

  if (!allowDecimal) {
    // Strip everything except digits (for integer-only inputs like Rupiah)
    const digitsOnly = trimmed.replace(/\D/g, '');
    if (!digitsOnly) return '';
    const stripped = digitsOnly.replace(/^0+(?=\d)/, '');
    return stripped.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  // Decimal mode: internal representation uses "." as decimal separator
  const hasDot = trimmed.includes('.');
  const [rawInt = '', ...rest] = trimmed.split('.');
  const intDigits = rawInt.replace(/\D/g, '');
  const formattedInt = intDigits
    ? intDigits.replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, '.')
    : hasDot
    ? '0'
    : '';

  if (!hasDot) return formattedInt;
  const decDigits = rest.join('').replace(/\D/g, '');
  return `${formattedInt},${decDigits}`;
}

/**
 * Parses user input (which may contain Indonesian thousand dots "1.000.000"
 * and optional comma decimals "1.000,5") back into a clean raw numeric string
 * suitable for JS Number() ("1000000" or "1000.5").
 */
export function parseIdNumberInput(
  input: string,
  allowDecimal = false,
  maxDecimals = 4
): string {
  if (!input) return '';
  const cleaned = input.replace(/[^\d.,]/g, '');
  if (!cleaned) return '';

  if (!allowDecimal) {
    const digits = cleaned.replace(/\D/g, '');
    if (!digits) return '';
    return digits.replace(/^0+(?=\d)/, '');
  }

  const hasComma = cleaned.includes(',');
  const dotCount = (cleaned.match(/\./g) || []).length;

  let intPart = '';
  let decPart = '';
  let hasDecimalSep = false;

  if (hasComma) {
    // Indonesian decimal format: "." is thousand separator, "," is decimal separator
    const [left = '', ...right] = cleaned.split(',');
    intPart = left.replace(/\D/g, '');
    decPart = right.join('').replace(/\D/g, '').slice(0, maxDecimals);
    hasDecimalSep = true;
  } else if (dotCount === 1) {
    // Disambiguate single dot: if formatted with thousands (exactly 3 trailing digits
    // and <= 3 leading digits) treat as thousand separator; otherwise decimal separator
    const [left = '', right = ''] = cleaned.split('.');
    const looksLikeThousands =
      right.length === 3 && left.length >= 1 && left.length <= 3 && left !== '0';
    if (looksLikeThousands) {
      intPart = `${left}${right}`.replace(/\D/g, '');
      hasDecimalSep = false;
    } else {
      intPart = left.replace(/\D/g, '');
      decPart = right.replace(/\D/g, '').slice(0, maxDecimals);
      hasDecimalSep = true;
    }
  } else if (dotCount > 1) {
    // Multiple dots -> thousand separators
    intPart = cleaned.replace(/\D/g, '');
    hasDecimalSep = false;
  } else {
    intPart = cleaned.replace(/\D/g, '');
    hasDecimalSep = false;
  }

  if (!intPart && !hasDecimalSep) return '';
  const normalizedInt = intPart ? intPart.replace(/^0+(?=\d)/, '') : '0';
  if (!hasDecimalSep) return normalizedInt;
  return `${normalizedInt}.${decPart}`;
}

function countSignificantChars(str: string, allowDecimal: boolean): number {
  let count = 0;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if ((ch >= '0' && ch <= '9') || (allowDecimal && ch === ',')) {
      count += 1;
    }
  }
  return count;
}

function findCaretPosForSignificantCount(
  formatted: string,
  targetCount: number,
  allowDecimal: boolean
): number {
  if (targetCount <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < formatted.length; i += 1) {
    const ch = formatted[i];
    if ((ch >= '0' && ch <= '9') || (allowDecimal && ch === ',')) {
      seen += 1;
      if (seen === targetCount) {
        return i + 1;
      }
    }
  }
  return formatted.length;
}

export const FormattedNumberInput: React.FC<FormattedNumberInputProps> = ({
  value,
  onValueChange,
  allowDecimal = false,
  maxDecimals = 4,
  className = '',
  placeholder,
  required,
  disabled,
  id,
  name,
  autoFocus,
  title,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const pendingCaretSigRef = useRef<number | null>(null);

  const displayValue = formatIdNumberString(value, allowDecimal);

  useLayoutEffect(() => {
    const sigCount = pendingCaretSigRef.current;
    if (sigCount === null) return;
    pendingCaretSigRef.current = null;
    const el = inputRef.current;
    if (!el || document.activeElement !== el) return;
    const nextPos = findCaretPosForSignificantCount(displayValue, sigCount, allowDecimal);
    try {
      el.setSelectionRange(nextPos, nextPos);
    } catch {
      // Ignore selection range errors on unsupported inputs
    }
  }, [displayValue, allowDecimal]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawText = e.target.value;
    const caretPos = e.target.selectionStart ?? rawText.length;

    // For decimals: let a newly typed trailing "." immediately turn into ","
    // for keyboards whose numpad only exposes "." instead of ","
    let normalizedText = rawText;
    let adjustedCaretPos = caretPos;
    if (
      allowDecimal &&
      !rawText.includes(',') &&
      rawText.length > displayValue.length &&
      caretPos === rawText.length &&
      rawText.endsWith('.')
    ) {
      const beforeLast = rawText.slice(0, -1).replace(/\./g, '');
      if (/^\d+$/.test(beforeLast)) {
        normalizedText = `${beforeLast},`;
        adjustedCaretPos = normalizedText.length;
      }
    }

    const sigBeforeCaret = countSignificantChars(
      normalizedText.slice(0, adjustedCaretPos),
      allowDecimal
    );
    pendingCaretSigRef.current = sigBeforeCaret;

    const parsed = parseIdNumberInput(normalizedText, allowDecimal, maxDecimals);
    onValueChange(parsed);
  };

  return (
    <input
      ref={inputRef}
      id={id}
      name={name}
      type="text"
      inputMode={allowDecimal ? 'decimal' : 'numeric'}
      autoComplete="off"
      value={displayValue}
      onChange={handleChange}
      placeholder={placeholder}
      required={required}
      disabled={disabled}
      autoFocus={autoFocus}
      title={title}
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
      className={className}
    />
  );
};
