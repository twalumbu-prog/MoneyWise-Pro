import { createContext, useContext } from 'react';
import { StyleSheet } from 'react-native';
import { fonts, textQuiet, type } from '../../../theme/tokens';

/** Every slide sits in the same minimum height so the card doesn't jump as it moves between them. */
export const SLIDE_MIN_HEIGHT = 96;
/** One type scale, row gap and leading-icon column for every slide, so the rows line up from slide to slide. */
export const ROW_GAP = 12;
export const LEAD = 24;
export const TEXT = type.body;
export const SUB = type.caption;
export const SUB_INK = textQuiet;

export const slideStyles = StyleSheet.create({
    /**
     * Fills the card whatever the slide height, with the rows stacked from the top at a fixed gap. (It used to be
     * `space-between`: the card is as tall as its tallest slide, so on a shorter slide the leftover height was spread
     * between the rows and the last one dropped to the bottom, leaving a hole in the middle.)
     */
    body: { flex: 1, justifyContent: 'flex-start', gap: ROW_GAP },
    centre: { minHeight: SLIDE_MIN_HEIGHT - 8, alignItems: 'center', justifyContent: 'center', gap: 6 },
    empty: { fontFamily: fonts.body, fontSize: type.body, color: textQuiet, textAlign: 'center', lineHeight: 18 },
    emptyTitle: { fontFamily: fonts.bodyBold, fontSize: type.title, color: '#000000', textAlign: 'center' },
    track: { height: 6, backgroundColor: '#E5E5E5', borderRadius: 12, overflow: 'hidden' },
    fill: { height: 6, backgroundColor: '#3B82F6', borderRadius: 60 },
});

/** True for the slide the card is showing (and Home is focused). Slides use it to replay an entrance animation each time they come into view. Standalone, always true. */
export const SlideActiveContext = createContext(true);
export const useSlideActive = () => useContext(SlideActiveContext);
