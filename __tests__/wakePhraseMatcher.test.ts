import { isSleepCommand, matchWakePhrase } from '../src/utils/wakePhraseMatcher';

describe('wakePhraseMatcher', () => {
  test('matches exact and punctuated Hey Assistant / Hello Assistant phrases', () => {
    expect(matchWakePhrase('Hey Assistant')).toEqual({
      matched: true,
      matchedPhrase: 'hey assistant',
      trailingCommand: '',
    });
    expect(matchWakePhrase('  Hello, assistant!  ')).toEqual({
      matched: true,
      matchedPhrase: 'hello assistant',
      trailingCommand: '',
    });
  });

  test('extracts trailing command while preserving original casing and punctuation', () => {
    expect(matchWakePhrase("Hey Assistant, what's the weather in New Delhi?")).toEqual({
      matched: true,
      matchedPhrase: 'hey assistant',
      trailingCommand: "what's the weather in New Delhi?",
    });
    expect(matchWakePhrase('Hello assistant: summarize my notes!')).toEqual({
      matched: true,
      matchedPhrase: 'hello assistant',
      trailingCommand: 'summarize my notes!',
    });
  });

  test('allows single leading conversational filler', () => {
    expect(matchWakePhrase('Okay, hey assistant turn off the timer')).toEqual({
      matched: true,
      matchedPhrase: 'hey assistant',
      trailingCommand: 'turn off the timer',
    });
  });

  test('matches phonetic and Devanagari variants', () => {
    expect(matchWakePhrase('hey assistent tell me a joke')).toEqual({
      matched: true,
      matchedPhrase: 'hey assistant',
      trailingCommand: 'tell me a joke',
    });
    expect(matchWakePhrase('हे असिस्टेंट मौसम बताओ')).toEqual({
      matched: true,
      matchedPhrase: 'hey assistant',
      trailingCommand: 'मौसम बताओ',
    });
    expect(matchWakePhrase('हेलो असिस्टेंट।')).toEqual({
      matched: true,
      matchedPhrase: 'hello assistant',
      trailingCommand: '',
    });
  });

  test('respects enabled wake phrase toggles and rejects unrelated utterances', () => {
    expect(matchWakePhrase('Hey Assistant', { wakeHeyAssistant: false, wakeHelloAssistant: true }).matched).toBe(false);
    expect(matchWakePhrase('Hello Assistant', { wakeHeyAssistant: true, wakeHelloAssistant: false }).matched).toBe(false);
    expect(matchWakePhrase('Please tell the assistant something').matched).toBe(false);
    expect(matchWakePhrase('').matched).toBe(false);
  });

  test('detects spoken sleep commands cleanly', () => {
    expect(isSleepCommand('Stop listening.')).toBe(true);
    expect(isSleepCommand('Goodbye, assistant!')).toBe(true);
    expect(isSleepCommand('Go to sleep')).toBe(true);
    expect(isSleepCommand('Tell me about sleep cycles')).toBe(false);
  });
});
