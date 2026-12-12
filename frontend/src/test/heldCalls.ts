import type { Mock } from 'vitest'

/** Each call of this mock held until it is answered: `answer(n, value)` settles the n-th call (from 0) with `value`. So
 *  a test can have two reads overlap and the older answer last. */
export function heldCalls(mock: Mock) {
  const answers: ((value: unknown) => void)[] = []
  mock.mockImplementation(() => new Promise(resolve => answers.push(resolve)))
  return (call: number, value: unknown) => answers[call](value)
}
