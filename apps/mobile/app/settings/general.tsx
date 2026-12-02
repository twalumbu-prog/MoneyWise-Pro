import { usePersonalAccount } from '../../src/hooks/usePersonalAccount';
import { AccountDetails } from '../../src/components/settings/AccountDetails';
import { MyProfilePage, SettingsPage } from '../../src/components/settings/SettingsPage';

/** A business's organisation settings. A personal account has one combined profile page. */
export default function GeneralSettingsScreen() {
    const { isPersonal } = usePersonalAccount();
    return isPersonal ? <MyProfilePage /> : <SettingsPage title="General Settings"><AccountDetails /></SettingsPage>;
}
