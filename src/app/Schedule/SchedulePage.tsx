import React, { useMemo, useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  SectionList,
  SectionListRenderItemInfo,
  SectionListData,
  StatusBar,
  ActivityIndicator,
  TextInputChangeEvent,
  Alert,
  useColorScheme,
} from 'react-native';
import Icon from '@components/Icon';
import { debugLog, debugError } from '@utils/Debug';
import { dayNames, formatNextAirDate } from '@utils/DateTime';
import { NavigationProp, useNavigation } from '@react-navigation/native';
import { useHeaderHeight } from '@react-navigation/elements';
import { ScheduleShow, ScheduleResponse } from '@customTypes/Schedule';
import { ScheduleService } from '@services/ScheduleService';
import { RecentlyPlayedService } from '@services/RecentlyPlayedService';
import { WmbrRouteName } from '@customTypes/Navigation';
import { COLORS, CORE_COLORS } from '@utils/Colors';

type ScheduleSectionItem = ScheduleShow & {
  /**
   * The Eastern calendar date represented by this show's schedule section,
   * encoded as noon UTC in milliseconds since the Unix epoch. This represents
   * the section's day, not the show's start time, and is used to determine
   * whether the show airs on that day. A number keeps navigation data serializable.
   */
  sectionDate: number;
};

const getShowFrequency = (show: ScheduleShow): string => {
  // Interpret alternates field with user-friendly terms
  switch (show.alternates) {
    case 0:
      // Every week
      return show.day === 7 ? 'Weekdays' : 'Weekly';
    case 1:
    case 2:
      // Every other week (alternating weeks)
      return show.day === 7
        ? 'Weekdays (Every Other Week)'
        : 'Every Other Week';
    case 5:
    case 6:
    case 7:
    case 8:
      // Once a month (one specific week out of 4)
      return show.day === 7 ? 'Weekdays (Once a Month)' : 'Once a Month';
    default:
      // Fallback
      return show.day === 7 ? 'Weekdays' : 'Weekly';
  }
};

export default function SchedulePage() {
  const navigation =
    useNavigation<NavigationProp<Record<WmbrRouteName, object | undefined>>>();

  const headerHeight = useHeaderHeight();

  const [schedule, setSchedule] = useState<ScheduleResponse | null>(null);
  const [currentShowTitle, setCurrentShowTitle] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const scheduleService = ScheduleService.getInstance();
  const recentlyPlayedService = RecentlyPlayedService.getInstance();

  useEffect(() => {
    const unsubscribe = recentlyPlayedService.subscribeToCurrentShow(show => {
      setCurrentShowTitle(show ?? undefined);
    });

    return unsubscribe;
  }, [recentlyPlayedService]);

  useEffect(() => {
    navigation.setOptions({
      headerSearchBarOptions: {
        headerIconColor: COLORS.TEXT.PRIMARY,
        autoCapitalize: 'none',
        shouldShowHintSearchIcon: false,
        placeholder: 'Search shows, hosts, or keywords',
        // hintTextColor: COLORS.TEXT.TERTIARY,
        // textColor: COLORS.TEXT.PRIMARY,
        onChangeText: (event: TextInputChangeEvent) =>
          setSearchQuery(event.nativeEvent.text),
      },
    });
  }, [navigation, setSearchQuery]);

  const fetchSchedule = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const scheduleData = await scheduleService.fetchSchedule();
      debugLog('Schedule data received:', scheduleData);
      setSchedule(scheduleData);
    } catch (err) {
      debugError('Error fetching schedule:', err);
      setError(
        `Failed to load schedule: ${err instanceof Error ? err.message : 'Unknown error'}`,
      );
    } finally {
      setLoading(false);
    }
  }, [scheduleService]);

  // instead fetch once on mount
  useEffect(() => {
    fetchSchedule();
  }, [fetchSchedule]);

  const handleShowPress = useCallback(
    async (scheduleShow: ScheduleShow) => {
      try {
        // fetch show cache (xml only)
        await recentlyPlayedService.fetchShowsCacheOnly();

        // find the show from the cache
        const show = recentlyPlayedService.getShowByName(scheduleShow.name);

        if (show && show.archives.length > 0) {
          navigation.navigate('ShowDetails' as WmbrRouteName, {
            show,
            scheduleShow,
          });
        } else {
          // If no archives found, show info message
          Alert.alert(
            scheduleShow.name,
            `No archived episodes found for "${scheduleShow.name}". This show may not have been archived yet or may use a different name in the archive system.`,
            [{ text: 'OK' }],
          );
        }
      } catch (err) {
        debugError('Error fetching show archives:', err);
        Alert.alert(
          'Error',
          'Unable to fetch archive data. Please try again later.',
          [{ text: 'OK' }],
        );
      }
    },
    [navigation, recentlyPlayedService],
  );

  const filteredShows = useMemo(() => {
    if (!schedule) return [];

    // First filter out TBA shows
    const nonTBAShows = schedule.shows.filter(
      show => show.name.toLowerCase() !== 'tba',
    );

    // Then apply search filter if query exists
    if (!searchQuery.trim()) return nonTBAShows;

    const lowercaseQuery = searchQuery.toLowerCase().trim();
    return nonTBAShows.filter(
      show =>
        show.name.toLowerCase().includes(lowercaseQuery) ||
        show.hosts.toLowerCase().includes(lowercaseQuery) ||
        show.description.toLowerCase().includes(lowercaseQuery),
    );
  }, [schedule, searchQuery]);

  const scheduleDays = scheduleService.getRollingScheduleDays(
    filteredShows,
    new Date(),
  );

  const currentDayName = dayNames[scheduleDays[0]?.date.getUTCDay()];

  const isCurrentShowForDay = useCallback(
    (show: ScheduleShow, dayName: string): boolean => {
      if (!currentShowTitle) return false;

      // Match by name (case insensitive)
      const isNameMatch =
        show.name.trim().toLowerCase() ===
        currentShowTitle.trim().toLowerCase();
      if (!isNameMatch) return false;

      // The service puts weekday shows only in their matching calendar sections.
      // Highlight a matching show only in today's section.
      return dayName === currentDayName;
    },
    [currentDayName, currentShowTitle],
  );

  const scheduleViewData: SectionListData<ScheduleSectionItem>[] = scheduleDays
    .map(({ date, shows }) => {
      const dayName = dayNames[date.getUTCDay()];
      return {
        title: dayName,
        key: dayName,
        data: shows.map(show => ({
          ...show,
          // Navigation receives this item too, so keep its fields serializable.
          sectionDate: date.getTime(),
        })),
      };
    })
    .filter(section => section.data.length > 0); // Only include days that have shows

  const firstSectionTitle = useMemo(
    () => scheduleViewData[0]?.title,
    [scheduleViewData],
  );

  const renderShow = useCallback(
    ({ item, section }: SectionListRenderItemInfo<ScheduleSectionItem>) => {
      const isCurrent = isCurrentShowForDay(item, section.title);
      const nextAirDate = scheduleService.getNextAirDate(
        item,
        new Date(item.sectionDate),
      );

      // Only mute and annotate shows that skip this section's date.
      const isInactive =
        nextAirDate !== null && nextAirDate.getTime() !== item.sectionDate;
      const nextAirDateText = isInactive ? formatNextAirDate(nextAirDate) : '';

      return (
        <TouchableOpacity
          style={[styles.showItem, isCurrent && styles.currentShowItem]}
          onPress={() => handleShowPress(item)}
          activeOpacity={0.7}
        >
          <View style={styles.showContent}>
            <View style={styles.showMainInfo}>
              <Text
                style={[
                  styles.showName,
                  isCurrent && styles.currentShowName,
                  isInactive && styles.inactiveShowLabel,
                ]}
                numberOfLines={1}
              >
                {item.name}
                {isCurrent && ' ● LIVE'}
              </Text>
              <Text
                style={[styles.showTime, isCurrent && styles.currentShowTime]}
              >
                {scheduleService.formatTime(item.time_str)}
              </Text>
            </View>

            {item.hosts && (
              <Text
                style={[
                  styles.showHosts,
                  isCurrent && styles.currentShowHosts,
                  isInactive && styles.inactiveShowLabel,
                ]}
                numberOfLines={1}
              >
                with {item.hosts}
              </Text>
            )}

            <Text
              style={[
                styles.showFrequency,
                isCurrent && styles.currentShowFrequency,
              ]}
            >
              {getShowFrequency(item)}
              {nextAirDateText}
            </Text>

            {item.description && (
              <Text
                style={[
                  styles.showDescription,
                  isCurrent && styles.currentShowDescription,
                ]}
                numberOfLines={2}
              >
                {item.description}
              </Text>
            )}
          </View>

          <Icon
            name={{
              ios: 'chevron.right',
              android: 'chevron-right',
            }}
            size={20}
            color={isCurrent ? CORE_COLORS.WMBR_GREEN : COLORS.TEXT.TERTIARY}
          />
        </TouchableOpacity>
      );
    },
    [handleShowPress, isCurrentShowForDay, scheduleService],
  );

  const renderSectionHeader = useCallback(
    ({ section }: { section: SectionListData<ScheduleSectionItem> }) => (
      <View
        style={[
          styles.daySection,
          section.title === firstSectionTitle && styles.firstDaySection,
        ]}
      >
        <Text style={styles.dayHeader}>{section.title}</Text>
      </View>
    ),
    [firstSectionTitle],
  );

  const colorScheme = useColorScheme();

  const statusBarColor =
    colorScheme === 'dark' ? CORE_COLORS.BLACK : CORE_COLORS.WHITE;

  return (
    <>
      <StatusBar
        barStyle={colorScheme === 'dark' ? 'light-content' : 'dark-content'}
        backgroundColor={statusBarColor}
      />

      <View style={styles.gradient}>
        <View style={[styles.contentWrapper, { paddingTop: headerHeight }]}>
          {loading ? (
            <View style={[styles.loadingContainer, styles.paddingContainer]}>
              <ActivityIndicator size="large" color={COLORS.TEXT.PRIMARY} />
              <Text style={styles.loadingText}>Loading schedule...</Text>
            </View>
          ) : error ? (
            <View style={[styles.errorContainer, styles.paddingContainer]}>
              <Text style={styles.errorText}>{error}</Text>
              <TouchableOpacity
                onPress={fetchSchedule}
                style={styles.retryButton}
              >
                <Text style={styles.retryButtonText}>Retry</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              {schedule?.shows?.length === 0 ? (
                <View style={styles.paddingContainer}>
                  <Text style={styles.debugText}>
                    No shows were parsed from XML
                  </Text>
                </View>
              ) : null}
              <SectionList
                contentInsetAdjustmentBehavior="automatic"
                style={styles.paddingContainer}
                stickySectionHeadersEnabled={true}
                sections={scheduleViewData}
                keyExtractor={item => `${item.id}-${item.sectionDate}`}
                renderItem={renderShow}
                renderSectionHeader={renderSectionHeader}
              />
            </>
          )}
        </View>
      </View>
    </>
  );
}

export const styles = StyleSheet.create({
  gradient: {
    backgroundColor: COLORS.BACKGROUND.PRIMARY,
    flex: 1,
  },
  contentWrapper: {
    flex: 1,
  },
  loadingContainer: {
    alignItems: 'center',
    paddingVertical: 40,
  },
  loadingText: {
    color: COLORS.TEXT.TERTIARY,
    marginTop: 16,
    fontSize: 16,
  },
  errorContainer: {
    alignItems: 'center',
    paddingVertical: 40,
  },
  errorText: {
    color: COLORS.TEXT.ALERT,
    textAlign: 'center',
    fontSize: 16,
    marginBottom: 20,
  },
  retryButton: {
    backgroundColor: COLORS.BUTTON.ALERT.BACKGROUND,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
  },
  retryButtonText: {
    color: COLORS.BUTTON.ALERT.TEXT,
    fontWeight: '600',
  },
  paddingContainer: {
    paddingHorizontal: 20,
  },
  daySection: {
    backgroundColor: COLORS.BACKGROUND.PRIMARY,
    marginBottom: 12,
  },
  firstDaySection: {
    paddingTop: 0,
  },
  dayHeader: {
    color: COLORS.TEXT.PRIMARY,
    fontSize: 22,
    fontWeight: 'bold',
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.BORDER.SUBTLE,
  },
  showItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 16,
    paddingHorizontal: 16,
    marginBottom: 12,
    backgroundColor: COLORS.CARD.SUBTLE.BACKGROUND,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.CARD.SUBTLE.BORDER,
  },
  inactiveShowLabel: {
    color: COLORS.TEXT.SECONDARY,
  },
  currentShowItem: {
    backgroundColor: COLORS.CARD.ACTIVE.BACKGROUND,
    borderColor: COLORS.CARD.ACTIVE.BORDER,
    borderWidth: 2,
  },
  showContent: {
    flex: 1,
    marginRight: 12,
  },
  showMainInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  showName: {
    color: COLORS.TEXT.PRIMARY,
    fontSize: 16,
    fontWeight: '600',
    flex: 1,
    marginRight: 8,
  },
  currentShowName: {
    color: CORE_COLORS.WMBR_GREEN,
    fontWeight: 'bold',
  },
  showTime: {
    color: COLORS.TEXT.SECONDARY,
    fontSize: 14,
    fontWeight: '500',
  },
  currentShowTime: {
    color: CORE_COLORS.WMBR_GREEN,
    fontWeight: '600',
  },
  showHosts: {
    color: COLORS.TEXT.SECONDARY,
    fontSize: 14,
    marginBottom: 4,
  },
  currentShowHosts: {
    color: COLORS.TEXT.PRIMARY,
  },
  showFrequency: {
    color: COLORS.TEXT.SECONDARY,
    fontSize: 11,
    fontStyle: 'italic',
    marginBottom: 4,
  },
  currentShowFrequency: {
    color: COLORS.TEXT.SECONDARY,
  },
  showDescription: {
    color: COLORS.TEXT.SECONDARY,
    fontSize: 12,
    lineHeight: 16,
  },
  currentShowDescription: {
    color: COLORS.TEXT.SECONDARY,
  },
  debugText: {
    color: COLORS.TEXT.PRIMARY,
    fontSize: 14,
    marginBottom: 10,
    textAlign: 'center',
  },
});
