import { IntelligenceScreen } from '../src/screens/IntelligenceScreen';

/** Intelligence as a page of its own: where the ask box above the iPhone tab bar leads while Intelligence isn't one of the tabs. */
export default function AssistantPage() {
    return <IntelligenceScreen standalone />;
}
