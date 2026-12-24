import { Alert } from 'react-native';

/**
 * Said before any bank message is read (Android), wherever it is switched on: capture was agreed to as mobile money only.
 * The same words in Settings and in onboarding, for personal and business accounts alike.
 */
export function askToReadBankMessages(onAgree: () => void): void {
    Alert.alert(
        'Read bank messages too?',
        'MoneyWise will also read texts and notifications that name a bank, such as FNB, Zanaco, Absa or Stanbic, and mention an amount. They are sent to MoneyWise and may include your balance and part of your account number.\n\nNothing is added to your accounts until you confirm it. Other messages stay on your phone. You can switch this off any time.',
        [{ text: 'Not now', style: 'cancel' }, { text: 'Turn on', onPress: onAgree }],
    );
}
