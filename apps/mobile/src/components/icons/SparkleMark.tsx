import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';

/** The four-point star that marks something MoneyWise suggested. */
export const SparkleMark = () => (
    <Svg width={16} height={16} viewBox="0 0 16 16" fill="none">
        <Defs><LinearGradient id="sparkleMark" x1="0" y1="0" x2="1" y2="1"><Stop offset="0" stopColor="#006AFF" /><Stop offset="1" stopColor="#C04BF2" /></LinearGradient></Defs>
        <Path d="M7 2.6Q8 .6 9 2.6C10 5 11 6 13.4 7Q15.4 8 13.4 9C11 10 10 11 9 13.4Q8 15.4 7 13.4C6 11 5 10 2.6 9Q.6 8 2.6 7C5 6 6 5 7 2.6Z" stroke="url(#sparkleMark)" strokeWidth={1.2} strokeLinejoin="round" />
    </Svg>
);
