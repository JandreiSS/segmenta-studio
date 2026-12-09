import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

const HIGHLIGHT_KEY = 'segmenta.destacar';

/** "Destacar": contorno amarelo em todas as marcações; fica ligado entre as sessões e telas. */
export function useHighlight(): [boolean, () => void] {
  const [highlight, setHighlight] = useState(false);
  useEffect(() => {
    AsyncStorage.getItem(HIGHLIGHT_KEY)
      .then((v) => setHighlight(v === '1'))
      .catch(() => undefined);
  }, []);
  const toggle = () =>
    setHighlight((h) => {
      AsyncStorage.setItem(HIGHLIGHT_KEY, h ? '0' : '1').catch(() => undefined);
      return !h;
    });
  return [highlight, toggle];
}
