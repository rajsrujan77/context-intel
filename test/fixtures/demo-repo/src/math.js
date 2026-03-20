export function add(a, b) {
  return a + b;
}

export function subtract(a, b) {
  return a - b;
}

export function safeDivide(a, b) {
  if (b === 0) {
    throw new Error("division by zero");
  }
  return a / b;
}
