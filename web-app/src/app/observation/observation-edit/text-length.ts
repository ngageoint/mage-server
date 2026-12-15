import { ValidatorFn } from '@angular/forms';

/**
 * The length of a text entry as the server counts it, which is without leading and trailing whitespace.
 */
export function textLength(value: unknown): number {
  return typeof value === 'string' ? value.trim().length : 0
}

/**
 * Like Angular's `Validators.maxLength`, but using {@link textLength}.
 */
export function maxTextLength(max: number): ValidatorFn {
  return control => {
    const actualLength = textLength(control.value)
    return actualLength > max ? { maxlength: { requiredLength: max, actualLength } } : null
  }
}
