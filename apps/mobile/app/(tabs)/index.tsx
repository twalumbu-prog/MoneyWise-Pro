import { HomeScreen } from '../../src/screens/HomeScreen';

/**
 * The first tab, for every account: Home. Personal accounts see their wallets, spending and savings; business (MoneyWise Pro) accounts see
 * the same page tuned to running a business: what needs approving, what is coming up, where the money stands. The Inbox (requests and
 * notifications) is one tap away behind the bell.
 */
export default function FirstTab() {
    return <HomeScreen />;
}
