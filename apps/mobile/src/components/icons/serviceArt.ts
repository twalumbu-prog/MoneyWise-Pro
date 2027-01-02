import type { ImageSourcePropType } from 'react-native';

/** The 3D pictures for the services. Transparent PNGs, drawn with no badge behind them. */
export const SERVICE_ART = {
    invest: require('../../../assets/service-icons/invest.png'),
    loans: require('../../../assets/service-icons/loans.png'),
    marketplace: require('../../../assets/service-icons/marketplace.png'),
    airtime: require('../../../assets/service-icons/airtime.png'),
    data: require('../../../assets/service-icons/data.png'),
    electricity: require('../../../assets/service-icons/electricity.png'),
    water: require('../../../assets/service-icons/water.png'),
    tv: require('../../../assets/service-icons/tv.png'),
    school: require('../../../assets/service-icons/school.png'),
} satisfies Record<string, ImageSourcePropType>;

/** The tile a picture sits in, the same on Home and on Bills: a very light grey fill and no outline. */
export const serviceTile = { borderRadius: 16, backgroundColor: '#F6F7F9' } as const;
export const serviceTilePressed = '#ECEEF2';
