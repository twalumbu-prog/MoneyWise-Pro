import { withDelay, withTiming, Easing } from 'react-native-reanimated';

/**
 * One transaction giving way to the next: the old one fades out as it drifts off, and only then does the new one fade in
 * from the other side. The two are never readable at once, so they can't run into each other the way a full-width push
 * does when the pages look alike. `dir` 1 = forward, -1 = back.
 */
const OUT_MS = 160;
const IN_MS = 320;
const DRIFT = 24;
const EASE = Easing.bezier(0.215, 0.61, 0.355, 1);

export const stepIn = (dir: { value: number }) => () => {
    'worklet';
    return {
        initialValues: { opacity: 0, transform: [{ translateX: DRIFT * dir.value }] },
        animations: {
            opacity: withDelay(OUT_MS, withTiming(1, { duration: IN_MS, easing: EASE })),
            transform: [{ translateX: withDelay(OUT_MS, withTiming(0, { duration: IN_MS, easing: EASE })) }],
        },
    };
};

export const stepOut = (dir: { value: number }) => () => {
    'worklet';
    return {
        initialValues: { opacity: 1, transform: [{ translateX: 0 }] },
        animations: {
            opacity: withTiming(0, { duration: OUT_MS }),
            transform: [{ translateX: withTiming(-DRIFT * dir.value, { duration: OUT_MS }) }],
        },
    };
};
