// A few primitives. No fixed heights anywhere, so text grows with the system font size,
// and rows wrap on narrow screens.
import type { ReactNode } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useColorScheme,
  type TextInputProps,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { palette, space, type Palette } from './theme';

export const useColors = (): Palette => palette(useColorScheme() === 'dark' ? 'dark' : 'light');

type Tone = 'text' | 'muted' | 'danger' | 'positive' | 'warning';

export function Txt(props: {
  children: ReactNode;
  tone?: Tone;
  variant?: 'title' | 'heading' | 'body' | 'small';
  testID?: string;
}) {
  const colors = useColors();
  const variant = props.variant ?? 'body';
  return (
    <Text
      testID={props.testID}
      accessibilityRole={variant === 'title' ? 'header' : undefined}
      style={[styles[variant], { color: colors[props.tone ?? 'text'] }]}
    >
      {props.children}
    </Text>
  );
}

export function Button(props: {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'danger';
  disabled?: boolean;
  selected?: boolean;
  testID?: string;
}) {
  const colors = useColors();
  const kind = props.kind ?? 'primary';
  const filled = kind === 'primary' || props.selected === true;
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled, selected: props.selected }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={[
        styles.button,
        {
          backgroundColor: filled ? colors.primary : colors.surface,
          borderColor: kind === 'danger' ? colors.danger : colors.primary,
          opacity: props.disabled ? 0.5 : 1,
        },
      ]}
    >
      <Text
        style={[
          styles.buttonText,
          {
            color: filled ? colors.onPrimary : kind === 'danger' ? colors.danger : colors.primary,
          },
        ]}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

export function Input({
  label,
  error,
  ...rest
}: TextInputProps & { label: string; error?: string }) {
  const colors = useColors();
  return (
    <View style={styles.field}>
      <Txt variant="small" tone="muted">
        {label}
      </Txt>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        {...rest}
        style={[
          styles.input,
          { color: colors.text, backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      />
      {error ? (
        <Txt variant="small" tone="danger">
          {error}
        </Txt>
      ) : null}
    </View>
  );
}

export function Row({ children }: { children: ReactNode }) {
  return <View style={styles.row}>{children}</View>;
}

export function Card({ children, testID }: { children: ReactNode; testID?: string }) {
  const colors = useColors();
  return (
    <View
      testID={testID}
      style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}
    >
      {children}
    </View>
  );
}

export function Screen({ children, scroll = true }: { children: ReactNode; scroll?: boolean }) {
  const colors = useColors();
  return (
    <SafeAreaView
      edges={['bottom', 'left', 'right']}
      style={[styles.flex, { backgroundColor: colors.background }]}
    >
      {scroll ? (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.flex, styles.content]}>{children}</View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: space.l, gap: space.m },
  title: { fontSize: 24, fontWeight: '700' },
  heading: { fontSize: 18, fontWeight: '600' },
  body: { fontSize: 16 },
  small: { fontSize: 13 },
  button: {
    minHeight: 44,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: space.l,
    paddingVertical: space.s,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { fontSize: 16, fontWeight: '600', textAlign: 'center' },
  field: { gap: space.xs },
  input: {
    minHeight: 44,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: space.m,
    paddingVertical: space.s,
    fontSize: 16,
  },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.s },
  card: { borderWidth: 1, borderRadius: 12, padding: space.m, gap: space.s },
});
