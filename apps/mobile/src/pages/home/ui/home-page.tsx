import { StyleSheet, Text, View, useColorScheme } from 'react-native';
import { palette } from '@/shared/ui/theme';

export function HomePage() {
  const colors = palette(useColorScheme() === 'dark' ? 'dark' : 'light');
  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
        Kitty
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  title: { fontSize: 28, fontWeight: '600' },
});
