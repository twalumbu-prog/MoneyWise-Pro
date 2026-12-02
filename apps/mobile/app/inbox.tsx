import { useRouter } from 'expo-router';
import { InboxScreen } from '../src/screens/InboxScreen';

/** The Inbox for a personal account, reached from the bell on Home. A root stack screen rather than a hidden tab: the system tab bar (iOS 26 / Android) cannot focus a hidden tab. */
export default function PersonalInbox() {
    const router = useRouter();
    return <InboxScreen onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))} />;
}
