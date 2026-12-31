import { useEffect, useRef } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { registerTarget } from '../../lib/tour';

/**
 * Wrap an element to make it something the walkthrough can point at. It adds no visual change and takes no part in
 * touch handling, so the element behaves exactly as before; the walkthrough only reads its position.
 */
export const TourTarget: React.FC<{ id: string; children: React.ReactNode; style?: StyleProp<ViewStyle> }> = ({ id, children, style }) => {
    const ref = useRef<View>(null);
    useEffect(() => (ref.current ? registerTarget(id, ref.current) : undefined), [id]);
    return <View ref={ref} collapsable={false} style={style}>{children}</View>;
};
