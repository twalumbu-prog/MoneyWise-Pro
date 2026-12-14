import React, { useEffect, useState } from 'react';
import { View, Text, Image, StyleSheet } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { onboardingService, organizationService, isPlaceholderBusinessName, type BusinessProfile, type PageProfile } from 'core';
import { colors, fonts } from '../../../theme/tokens';
import { supabase } from '../../../lib/supabase';
import { uploadToBucket } from '../../../lib/uploads';
import { INDUSTRIES } from '../constants';
import { BizShell, Card, Field, Pill, SectionLabel, text, type Shell } from './ui';

/** One profile screen: logo, phone, city and industry, pre-filled from a connected Facebook page. */
export function StepProfile({ shell, organizationId, organizationName, logoUrl, profile, onLogoChanged, onNameChanged, onSave }: {
    shell: Shell;
    organizationId: string;
    organizationName: string;
    logoUrl: string | null;
    profile: BusinessProfile | null;
    onLogoChanged: (url: string) => void;
    onNameChanged: (name: string) => Promise<void>;
    onSave: (patch: Partial<BusinessProfile>) => void;
}) {
    const [page, setPage] = useState<PageProfile | null>(null);
    const [phone, setPhone] = useState(profile?.phone || '');
    const [city, setCity] = useState(profile?.city || '');
    const [industries, setIndustries] = useState<string[]>(profile?.industries || []);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Fill whatever is still empty from the connected Facebook page.
    useEffect(() => {
        onboardingService.getPageProfile().then(({ profile: p }) => {
            if (!p) return;
            setPage(p);
            setPhone((v) => v || p.phone || '');
            setCity((v) => v || p.city || '');
            if (p.name && isPlaceholderBusinessName(organizationName)) void onNameChanged(p.name).catch(() => undefined);
        }).catch(() => undefined);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const upload = async () => {
        setError(null);
        try {
            const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.8 });
            const asset = r.canceled ? null : r.assets?.[0];
            if (!asset) return;
            setBusy(true);
            const mimeType = asset.mimeType || 'image/jpeg';
            const path = `${organizationId}/logo-${Date.now()}.${mimeType.split('/')[1].replace('jpeg', 'jpg')}`;
            await uploadToBucket('organization-logos', path, { uri: asset.uri, mimeType, name: path.split('/')[1] } as any);
            const url = supabase.storage.from('organization-logos').getPublicUrl(path).data.publicUrl;
            await organizationService.updateOrganization({ logo_url: url });
            onLogoChanged(url);
        } catch (e: any) {
            setError(e?.message || 'Could not upload the logo.');
        } finally {
            setBusy(false);
        }
    };

    const usePagePicture = async () => {
        setBusy(true); setError(null);
        try { onLogoChanged((await onboardingService.usePagePicture()).logoUrl); }
        catch (e: any) { setError(e?.message || 'Could not use that picture.'); }
        setBusy(false);
    };

    const ready = phone.replace(/\D/g, '').length >= 7 && industries.length > 0;
    const toggle = (i: string) => setIndustries((x) => (x.includes(i) ? x.filter((v) => v !== i) : [...x, i]));

    return (
        <BizShell shell={shell} continueDisabled={!ready} busy={busy} onContinue={() => onSave({ phone: phone.trim(), city: city.trim() || null, industries })}>
            <Card style={{ gap: 12 }}>
                <View style={styles.row}>
                    {logoUrl ? <Image source={{ uri: logoUrl }} style={styles.logo} accessibilityLabel="Logo" />
                        : <View style={[styles.logo, styles.blank]}><Text style={styles.initial}>{organizationName.slice(0, 1).toUpperCase()}</Text></View>}
                    <View style={{ flex: 1 }}>
                        <Text style={text.bold}>{organizationName}</Text>
                        <Text style={text.small}>Your logo shows on your store, links and receipts.</Text>
                    </View>
                </View>
                <View style={styles.wrap}>
                    <Pill label={logoUrl ? 'Change logo' : 'Upload logo'} busy={busy} onPress={() => void upload()} />
                    {page?.pictureUrl ? <Pill label="Use page picture" disabled={busy} onPress={() => void usePagePicture()} /> : null}
                </View>
            </Card>

            <View style={{ gap: 14, marginTop: 18 }}>
                <Field label="Business phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="+260 97 123 4567" />
                <Field label="City or town" optional value={city} onChangeText={setCity} placeholder="Lusaka" autoCapitalize="words" />
            </View>
            {page ? <Text style={[text.small, { marginTop: 8 }]}>Filled in from your Facebook page. Change anything that’s out of date.</Text> : null}

            <SectionLabel>What does your business do?</SectionLabel>
            <View style={styles.wrap}>
                {INDUSTRIES.map((i) => <Pill key={i} label={i} selected={industries.includes(i)} onPress={() => toggle(i)} />)}
            </View>
            {page?.category && !industries.length ? <Text style={[text.small, { marginTop: 8 }]}>Your page says: {page.category}</Text> : null}
            {error && <Text style={[text.error, { marginTop: 12 }]}>{error}</Text>}
        </BizShell>
    );
}

const styles = StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    logo: { width: 60, height: 60, borderRadius: 16 },
    blank: { backgroundColor: colors.canvas, alignItems: 'center', justifyContent: 'center' },
    initial: { fontFamily: fonts.bodyBold, fontSize: 20, color: colors.textMuted },
});
