import { useState } from 'react';

// "I read what I am signing" holds for the text it was ticked on, so it comes off when anything in it changes.
export function useRead(text: string): [boolean, (on: boolean) => void] {
  const [readText, setReadText] = useState('');
  return [text !== '' && readText === text, (on) => setReadText(on ? text : '')];
}
