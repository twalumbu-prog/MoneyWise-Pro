import { usePersonalAccount } from '../../src/hooks/usePersonalAccount';
import { PayoutDetails } from '../../src/components/settings/PayoutDetails';
import { MyProfilePage, SettingsPage } from '../../src/components/settings/SettingsPage';

/** In a business: your own payout details. A personal account has one combined profile page. */
export default function ProfileSettingsScreen() {
    const { isPersonal } = usePersonalAccount();
    return isPersonal ? <MyProfilePage /> : <SettingsPage title="My Profile"><PayoutDetails identity /></SettingsPage>;
}
