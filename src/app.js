import { APP_CONFIG, isSupabaseConfigured } from '../config.js?v=126';
import { fetchLatestExchangeRatesToJpy } from './services/exchangeRate.js?v=126';
import {
  clearLastAuthUser,
  isLikelyNetworkError,
  loadLastAuthUser,
  saveLastAuthUser,
} from './services/offlineStore.js?v=126';
import {
  MotoRepository,
  clearSignedUrlCache,
  deriveThumbnailPath,
  findCachedPathBySignedUrl,
  getDemoThumbnailDataUrl,
  invalidateSignedUrlCache,
  loadCachedSettings,
  normalizeAndValidateUsername,
} from './services/repository.js?v=126';
import {
  getCurrentSession,
  getSupabaseClient,
  getSupabaseLoadError,
  sendPasswordResetEmail,
  signInWithEmail,
  signOutUser,
  signUpWithEmail,
  updateUserPassword,
} from './services/supabaseClient.js?v=126';
import { renderFuelChart, renderSummaryMonthlyChart } from './ui/chart.js?v=126';
import { PhotoLightbox, bindLongPressPhotoPreview } from './ui/lightbox.js?v=126';
import { ModalManager } from './ui/modals.js?v=126';
import { OPENFREEMAP_STYLES, TripRouteMapController } from './ui/tripMap.js?v=126';
import {
  SHOWCASE_PART_CATEGORIES,
  SHOWCASE_PART_CATEGORY_MAP,
  SLATE_BLUE_DEFAULT_THEME,
  buildInlinePillStyleAttr,
  buildManageCardStyleAttr,
  buildSummaryHeroStyleAttr,
  buildTripAccentStyleAttr,
  computeVehicleThemeTokens,
  getBikeCareRecommendations,
  getBikeCategoryMeta,
  getCoolingMeta,
  getThemeColorMeta,
  getVehicleSummaryChartColor,
  hasShowcaseProfileData,
  isSignatureFeatureTag,
  normalizeShowcaseProfile,
  resolveBikeTheme,
} from './utils/bikeKnowledge.js?v=126';
import {
  CURRENCIES,
  CURRENCY_ORDER,
  FOREIGN_CURRENCIES,
  MAINTENANCE_CATEGORIES,
  convertCurrency,
  escapeHtml,
  formatCurrency,
  formatDate,
  formatDateTime,
  formatNumber,
  formatRateToJpy,
  getAvatarImageStyle,
  getCategoryMeta,
  getCoverImageStyle,
  getCurrencyMeta,
  getImageCropStyle,
  normalizeCurrencyCode,
  normalizeExchangeRates,
  normalizeHomeCurrencies,
} from './utils/currency.js?v=126';
import {
  TRIP_EXPENSE_CATEGORIES,
  TRIP_EXPENSE_CATEGORY_MAP,
  addWaypointsToRoute,
  attachPhotoToWaypoint,
  buildOdoCandidatesForBike,
  calculateBikeStats,
  calculateOverallSummary,
  calculateTripSettlement,
  calculateTripStats,
  computeStraightRouteDistanceKm,
  computeWaypointsSignature,
  detachPhotoFromWaypoint,
  duplicateWaypointInRoute,
  extractRentalSessions,
  getSpotPhotoPaths,
  getTripExpenseQuickAmounts,
  getWaypointPhotoIds,
  isTripRouteDirty,
  markRouteDirtyKeepingGeoJson,
  normalizeSplitConfig,
  normalizeTripExpenseType,
  normalizeTripRouteData,
  splitTripSpotsAndExpenses,
} from './utils/fuelCalculator.js?v=126';
import { compressImageFile, extractPhotoDateFromFile, formatBytes } from './utils/imageCompressor.js?v=126';
import { invokeTripEdgeFunction } from './utils/mapsRouteUtils.js?v=126';
import { filterDuplicatePhotoFiles, rememberPhotoFingerprint } from './utils/photoDedupeUtils.js?v=126';

const DEMO_MODE_SESSION_KEY = 'motolog_demo_mode_active';
const SELECTED_BIKE_KEY = 'motolog_selected_bike_id';
const SYNC_DONE_TOAST_KEY = 'motolog_sync_done_toast_v1';
const VEHICLE_PILL_STYLE_KEY = 'motolog_vehicle_pill_style_v1';
const GARAGE_DEFAULT_TAB_KEY = 'motolog_garage_default_tab_v1';
const TRIP_MAP_SHOW_NUMBERS_KEY = 'motolog_trip_map_show_numbers_v1';
const TRIP_MAP_MARKER_MODE_KEY = 'motolog_trip_map_marker_mode_v1';
const LEGACY_TRIP_MAP_TERRAIN_KEY = 'motolog_trip_map_terrain_v1';
const PENDING_FRIEND_LOOKUP_KEY = 'motolog_pending_friend_lookup_v1';

// 過去バージョンの 3D 地形保存値が残っていても起動時に削除し、常に 3D OFF から開始する
try {
  localStorage.removeItem(LEGACY_TRIP_MAP_TERRAIN_KEY);
} catch {
  // ignore
}

function loadTripMapMarkerMode() {
  try {
    return localStorage.getItem(TRIP_MAP_MARKER_MODE_KEY) === 'pin' ? 'pin' : 'photo';
  } catch {
    return 'photo';
  }
}

function syncTripMapTerrainButtonUi(enabled, btnEl = null) {
  const isOn = Boolean(enabled);
  const btn = btnEl || appRoot?.querySelector?.('[data-trip-map-toggle-terrain]');
  if (!btn) return;
  btn.classList.toggle('is-active', isOn);
  btn.setAttribute('aria-pressed', isOn ? 'true' : 'false');
  btn.textContent = isOn ? '⛰️ 3D ON' : '⛰️ 3D OFF';
}

function syncTripMapFollowButtonUi(enabled) {
  const isOn = Boolean(enabled);
  appRoot?.querySelectorAll?.('[data-trip-map-toggle-follow]').forEach((btn) => {
    btn.classList.toggle('is-active', isOn);
    btn.setAttribute('aria-pressed', isOn ? 'true' : 'false');
    btn.textContent = isOn ? '🎥 追従 ON' : '🎥 追従 OFF';
  });
}

function formatTraceDistanceText(traveledKm, totalKm) {
  const tot = Number(totalKm) || 0;
  const trv = Math.max(0, Math.min(tot, Number(traveledKm) || 0));
  return `${trv.toFixed(1)} / ${tot.toFixed(1)} km`;
}

function syncTripMapTraceDistanceUi(traveledKm, totalKm, progress) {
  const distEl = document.getElementById('trip-map-trace-dist-label');
  if (distEl) {
    distEl.textContent = formatTraceDistanceText(traveledKm, totalKm);
  }
  const pctEl = document.getElementById('trip-map-trace-pct-label');
  if (pctEl) {
    pctEl.textContent = `${Math.round(Math.max(0, Math.min(1, Number(progress) || 0)) * 100)}%`;
  }
}

// ?friend=username 招待リンクを初期起動時に記憶し、URL からクリーンアップ（認証後へ自動引き継ぎ）
(function captureInitialFriendLinkParam() {
  try {
    const u = new URL(window.location.href);
    const friendParam = u.searchParams.get('friend');
    if (friendParam && friendParam.trim()) {
      const cleaned = friendParam.trim().replace(/^@+/, '');
      if (cleaned) {
        sessionStorage.setItem(PENDING_FRIEND_LOOKUP_KEY, cleaned);
      }
      u.searchParams.delete('friend');
      window.history.replaceState({}, document.title, u.pathname + u.search + u.hash);
    }
  } catch {
    // ignore
  }
})();

function loadTripMapShowNumbers() {
  try {
    return localStorage.getItem(TRIP_MAP_SHOW_NUMBERS_KEY) !== '0';
  } catch {
    return true;
  }
}

function loadGarageDefaultTab() {
  try {
    return localStorage.getItem(GARAGE_DEFAULT_TAB_KEY) === 'fuel' ? 'fuel' : 'showcase';
  } catch {
    return 'showcase';
  }
}

function loadVehiclePillStyle() {
  try {
    return localStorage.getItem(VEHICLE_PILL_STYLE_KEY) === 'underline'
      ? 'underline'
      : 'border-bg';
  } catch {
    return 'border-bg';
  }
}

function applyVehiclePillStyle(style) {
  const normalized = style === 'underline' ? 'underline' : 'border-bg';
  document.documentElement.dataset.pillStyle = normalized;
  return normalized;
}

const LAST_VEHICLE_BY_CATEGORY_KEY = 'motolog_last_vehicle_by_category_v1';

function normalizeOwnershipCategory(val) {
  if (val === 'rental') return 'rental';
  if (val === 'wishlist') return 'wishlist';
  return 'owned';
}

function loadLastSelectedVehiclesByCategory() {
  try {
    const raw = localStorage.getItem(LAST_VEHICLE_BY_CATEGORY_KEY);
    if (!raw) return { owned: null, rental: null, wishlist: null };
    const parsed = JSON.parse(raw);
    return {
      owned: typeof parsed?.owned === 'string' && parsed.owned ? parsed.owned : null,
      rental: typeof parsed?.rental === 'string' && parsed.rental ? parsed.rental : null,
      wishlist: typeof parsed?.wishlist === 'string' && parsed.wishlist ? parsed.wishlist : null,
    };
  } catch {
    return { owned: null, rental: null, wishlist: null };
  }
}

function saveLastSelectedVehiclesByCategory(map) {
  try {
    localStorage.setItem(LAST_VEHICLE_BY_CATEGORY_KEY, JSON.stringify(map || {}));
  } catch {
    // ignore storage errors
  }
}

const repo = new MotoRepository();
const modals = new ModalManager();
const tripMapController = new TripRouteMapController();
const tripMapModalController = new TripRouteMapController();
const lightbox = new PhotoLightbox();

const state = {
  screen: 'boot', // 'boot' | 'auth' | 'app'
  authTab: 'signin', // 'signin' | 'signup'
  mode: 'demo', // 'supabase' | 'demo'
  user: null,
  realtimeStatus: 'demo', // 'synced' | 'connecting' | 'error' | 'offline' | 'demo'
  pendingSyncCount: 0,
  isSyncingOutbox: false,
  isManualSyncing: false,
  localSnapshotUpdatedAt: null,
  keyImageCacheStats: null, // { count: number, max: number } | null
  authListenerAttached: false,

  settings: loadCachedSettings(),
  bikes: [],
  fuelLogs: [],
  maintenanceLogs: [],
  tripLogs: [],
  bikeMembers: [],
  profiles: [],
  tripMembers: [],
  tripTableMissing: false,
  sharingTableMissing: false,
  profilesTableMissing: false,
  tripSharingTableMissing: false,
  photoUrlMap: new Map(),

  activeNav: 'garage', // 'garage' | 'summary' | 'trips' | 'bikes' | 'settings'
  activeBikeId: localStorage.getItem(SELECTED_BIKE_KEY) || null,
  garageDefaultTab: loadGarageDefaultTab(), // 'showcase' | 'fuel'
  activeBikeTab: loadGarageDefaultTab(), // 'showcase' | 'fuel' | 'maintenance' | 'rental'
  activeShowcaseGalleryBikeId: null,
  showcaseGalleryFilter: 'pinned', // 'pinned' | 'all'
  showcaseGallerySelectMode: false,
  showcaseGallerySelectedIds: new Set(),
  showcasePartsExpandedIds: new Set(),
  garageOwnershipTab: 'owned', // 'owned' | 'rental' | 'wishlist'
  lastSelectedVehicleIdByCategory: loadLastSelectedVehiclesByCategory(),
  bikeSwitcherScrollLeftByCategory: { owned: 0, rental: 0, wishlist: 0 },
  shouldEnsureSelectedPillVisible: true,
  tripFilterBikeId: 'all', // 'all' | bike.id
  activeTripId: null,
  activeTripDetailTab: 'memories', // 'memories' | 'map' | 'cost'
  tripMapTapMode: null, // null | 'spot' | 'via' | 'assign-photo'
  tripMapAssignPhoto: null, // { photoId, label, takenAt, url } | null
  tripMapTraceSpeed: 1,
  tripMapTracePauseAtSpots: true,
  tripMapTracePlaying: false,
  tripMapTracePaused: false,
  tripMapTraceProgress: 0,
  tripMapTraceTraveledKm: 0,
  tripMapTraceTotalKm: 0,
  tripMapTraceIconOverride: null, // null | 'motorcycle' | 'motor_scooter' | 'auto'
  tripMapEditingWaypointId: null,
  tripMapFocusedWaypointId: null,
  tripMapEditMode: false,
  tripMapComputingRoute: false,
  tripMapFullscreenOpen: false,
  tripMapShowNumbers: loadTripMapShowNumbers(),
  tripMapMarkerMode: loadTripMapMarkerMode(), // 'photo' | 'pin'
  tripMapTerrainEnabled: false,
  tripMapFollowCamera: false,
  tripMapInsertViaContext: null, // { insertAt, prevWp, nextWp } | null
  tripMapAutoStartTrace: false,
  tripCostSubTab: 'summary', // 'summary' | 'records' | 'split'
  tripQuickCategory: 'toll', // 'toll' | 'parking' | 'ferry' | 'lodging' | 'food' | 'sightseeing' | 'other'
  tripSummaryExpandedGroups: new Set(), // 'fuel' | 'transport' | 'stay'
  activeTripAlbumView: false,
  tripExpensesExpandedIds: new Set(),
  tripMembersExpandedIds: new Set(),
  bikesManageTab: 'owned', // 'owned' | 'rental'
  summaryOwnershipTab: 'owned', // 'owned' | 'rental'
  summaryBikeFilterId: 'all', // 'all' | bike.id
  summaryPeriod: 'all', // '6m' | '12m' | 'all'
  summarySelectedSlot: null, // null -> 1番目の生活拠点通貨 | 通貨コード | 'other'
  summaryOtherSourceCurrency: 'ALL', // 'ALL' | 他通貨コード
  summaryOtherConvertTo: null, // null -> 1番目の生活拠点通貨 | 生活拠点通貨コード
  rateEditFromCurrency: null, // 設定画面で編集中の変換元通貨（null時は自動選択）
  rateEditToCurrency: null, // 設定画面で編集中の換算先通貨（null時は第1生活拠点通貨）
  settingsDisplayOpen: false,
  settingsHomeCurrencyOpen: false,
  settingsRateOpen: false,
  settingsSharingOpen: false,
  settingsFeedbackOpen: false,
  settingsFeedbackHistoryOpen: false,
  settingsSubView: 'main', // 'main' | 'friends'
  lastContentNav: 'garage',
  authPolicyAgreed: false,
  pendingPasswordRecovery: false,
  passwordRecoveryModalOpen: false,
  isOwnerAdmin: false,
  ownerReceivedFeedbackCount: 0,
  myFeedbackReports: [],
  feedbackAttachmentUrlMap: new Map(),
  feedbackMissingMigration: false,
  feedbackLoaded: false,
  feedbackDraftCategory: 'bug',
  feedbackDraftMessage: '',
  feedbackDraftAttachment: null,
  isSubmittingFeedback: false,
  friendsOverview: {
    missingMigration: false,
    my_username: null,
    friends: [],
    incoming_requests: [],
    outgoing_requests: [],
    incoming_invites: [],
    outgoing_invites: [],
    pending_count: 0,
  },
  friendsLoaded: false,
  friendUsernameEditing: false,
  friendUsernameDraft: '',
  friendUsernameCheck: { state: 'idle', available: false, reason: '', normalized: '' },
  friendUsernameSaving: false,
  friendUsernameError: '',
  friendSearchQuery: '',
  friendSearchBusy: false,
  friendSearchResult: null,
  friendSearchError: '',
  vehiclePillStyle: loadVehiclePillStyle(),
  justActivatedPillKey: null,
  settingsPreviewActiveId: 'ninja_h2',
  isEditingProfile: false,
  editingRentalSessionId: null, // null | '__new__' | session.id
  profileDraftNickname: null,
  profileDraftAvatar: null, // { blob, dataUrl, ... } | null
  profileDraftRemoveAvatar: false,
  profileDraftPosX: null,
  profileDraftPosY: null,
  profileDraftScale: null,
  isSavingProfile: false,
  openDetailsBikeId: null,
  customTrackersOpen: false,
  careTipsOpen: false,
  fuelHistoryShowAll: false,
  maintHistoryShowAll: false,
  maintHistoryCategory: 'all',

  rateFetchFeedback: null, // { type: 'success' | 'fallback', message: string }
  isFetchingRate: false,
  loadError: null,
  authUrlError: null,
};

const appRoot = document.getElementById('app');
const toastRoot = document.getElementById('toast-root');

function dedupeById(list = []) {
  const map = new Map();
  for (const item of list) {
    if (item && item.id) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}

function upsertById(list, record) {
  if (!record || !record.id) return list;
  const idx = list.findIndex((item) => item.id === record.id);
  if (idx === -1) {
    list.push(record);
  } else {
    list[idx] = { ...list[idx], ...record };
  }
  return list;
}

function renderUiIcon(name, className = 'ui-accent-svg') {
  const cls = escapeHtml(className);
  switch (name) {
    case 'fuel':
      return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 22V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v17"/><path d="M2 22h14"/><path d="M7 7h4v4H7z"/><path d="M15 9h2a2 2 0 0 1 2 2v5a1.5 1.5 0 0 0 3 0v-6.5L19.5 7"/></svg>`;
    case 'wrench':
      return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>`;
    case 'key':
      return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7.5" cy="15.5" r="4.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/></svg>`;
    case 'sparkle':
      return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z"/></svg>`;
    case 'shield':
      return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>`;
    default:
      return '';
  }
}

/**
 * 選択中車両のカラー＆塗装質感（theme_primary / theme_accent / theme_finish）から
 * :root の動的 CSS カスタムプロパティと PWA ステータスバーを一括更新する
 */
function applyThemeColor(bikeOrThemeInput) {
  const tokens = computeVehicleThemeTokens(bikeOrThemeInput);
  const rootEl = document.documentElement;
  const root = rootEl.style;

  for (const [prop, val] of Object.entries(tokens.cssVars)) {
    root.setProperty(prop, val);
  }
  rootEl.classList.toggle('is-light-hero', Boolean(tokens.isLightHero));
  rootEl.dataset.themeFinish = tokens.finish;
  rootEl.dataset.themeSurface = tokens.isLightPlatinum ? 'light-platinum' : '';

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', '#0f172a');
  }
}

function syncActiveBikeTheme() {
  if (state.screen !== 'app' || state.bikes.length === 0) {
    applyThemeColor('orange');
    return;
  }
  let themeBike = null;
  if (state.activeNav === 'summary') {
    if (state.summaryBikeFilterId && state.summaryBikeFilterId !== 'all') {
      themeBike = state.bikes.find((b) => b.id === state.summaryBikeFilterId) || null;
    }
  } else if (state.activeNav === 'trips') {
    if (state.activeTripId) {
      const activeTrip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (activeTrip) {
        themeBike = state.bikes.find((b) => b.id === activeTrip.bike_id) || null;
        if (!themeBike) {
          // 車両未設定の旅はデフォルトのスレートブルーを適用
          applyThemeColor(SLATE_BLUE_DEFAULT_THEME);
          return;
        }
      }
    } else if (state.tripFilterBikeId === '__rental__') {
      themeBike = getVehiclesByOwnership('rental')[0] || null;
    } else if (state.tripFilterBikeId && state.tripFilterBikeId !== 'all') {
      themeBike = state.bikes.find((b) => b.id === state.tripFilterBikeId) || null;
    }
  }
  const activeBike = themeBike || state.bikes.find((b) => b.id === state.activeBikeId) || state.bikes[0];
  applyThemeColor(activeBike || 'orange');
}

function compareBikesInGroup(a, b) {
  const orderA = Number.isFinite(Number(a?.sort_order)) ? Number(a.sort_order) : 0;
  const orderB = Number.isFinite(Number(b?.sort_order)) ? Number(b.sort_order) : 0;
  if (orderA !== orderB) return orderA - orderB;
  const timeA = new Date(a?.created_at || 0).getTime();
  const timeB = new Date(b?.created_at || 0).getTime();
  if (timeA !== timeB) return timeA - timeB;
  return String(a?.name || '').localeCompare(String(b?.name || ''), 'ja');
}

function getVehicleGroupOrder(ownershipTab) {
  const isRental = ownershipTab === 'rental';
  const raw = isRental
    ? state.settings?.rental_vehicle_group_order
    : state.settings?.owned_vehicle_group_order;
  return raw === 'car_first' ? 'car_first' : 'bike_first';
}

function isOwnedOrSharedBike(bike) {
  if (!bike) return false;
  if (state.mode !== 'supabase' || !state.user?.id) return true;
  const myId = String(state.user.id);
  if (String(bike.user_id) === myId) return true;
  return (state.bikeMembers || []).some(
    (m) => String(m.bike_id) === String(bike.id) && String(m.user_id) === myId
  );
}

function getGarageBikes() {
  return (state.bikes || []).filter(isOwnedOrSharedBike);
}

function getVehicleGroupsByOwnership(ownershipTab) {
  const mode =
    ownershipTab === 'rental' || ownershipTab === 'wishlist' ? ownershipTab : 'owned';
  const filtered = getGarageBikes().filter((b) => {
    if (mode === 'rental') return b.ownership_type === 'rental';
    if (mode === 'wishlist') return b.ownership_type === 'wishlist';
    return b.ownership_type !== 'rental' && b.ownership_type !== 'wishlist';
  });
  const motos = filtered.filter((b) => b.vehicle_type !== 'car').sort(compareBikesInGroup);
  const cars = filtered.filter((b) => b.vehicle_type === 'car').sort(compareBikesInGroup);
  const groupOrder = getVehicleGroupOrder(mode === 'rental' ? 'rental' : 'owned');
  const ordered = groupOrder === 'car_first' ? [...cars, ...motos] : [...motos, ...cars];
  return { motos, cars, groupOrder, ordered };
}

function getVehiclesByOwnership(ownershipTab) {
  return getVehicleGroupsByOwnership(ownershipTab).ordered;
}

function getNextSortOrderForGroup(ownershipType, vehicleType, excludeBikeId = null) {
  const mode =
    ownershipType === 'rental' || ownershipType === 'wishlist' ? ownershipType : 'owned';
  const isCar = vehicleType === 'car';
  const peers = getGarageBikes().filter((b) => {
    if (excludeBikeId && b.id === excludeBikeId) return false;
    const bMode =
      b.ownership_type === 'rental' || b.ownership_type === 'wishlist'
        ? b.ownership_type
        : 'owned';
    const bCar = b.vehicle_type === 'car';
    return bMode === mode && bCar === isCar;
  });
  if (peers.length === 0) return 0;
  const maxOrder = peers.reduce((max, b) => {
    const val = Number.isFinite(Number(b.sort_order)) ? Number(b.sort_order) : 0;
    return Math.max(max, val);
  }, -1);
  return maxOrder + 1;
}

function isBikeOwner(bike) {
  if (!bike) return false;
  if (state.mode !== 'supabase' || !state.user?.id) return true;
  return String(bike.user_id) === String(state.user.id);
}

function getBikeMembersForBike(bikeId) {
  if (!bikeId) return [];
  return (state.bikeMembers || []).filter((m) => String(m.bike_id) === String(bikeId));
}

function isBikeShared(bike) {
  if (!bike) return false;
  return !isBikeOwner(bike) || getBikeMembersForBike(bike.id).length > 0;
}

function isTripOwner(trip) {
  if (!trip) return false;
  if (state.mode !== 'supabase' || !state.user?.id) return true;
  return String(trip.user_id) === String(state.user.id);
}

function getTripMembersForTrip(tripId) {
  if (!tripId) return [];
  return (state.tripMembers || []).filter((m) => String(m.trip_id) === String(tripId));
}

function getAcceptedTripMembersForTrip(tripId) {
  return getTripMembersForTrip(tripId).filter((m) => (m.status || 'accepted') === 'accepted');
}

function getPendingTripInvitations() {
  const uid = String(state.user?.id || '').trim();
  if (!uid) return [];
  const pendingRows = (state.tripMembers || []).filter(
    (m) => String(m.user_id) === uid && m.status === 'pending'
  );
  const results = [];
  for (const row of pendingRows) {
    const trip = (state.tripLogs || []).find((t) => String(t.id) === String(row.trip_id));
    if (!trip || isTripOwner(trip)) continue;
    const bike = (state.bikes || []).find((b) => String(b.id) === String(trip.bike_id)) || null;
    const inviterProfile = getProfileDisplay(row.invited_by || trip.user_id, '');
    results.push({ memberRow: row, trip, bike, inviterProfile });
  }
  return results;
}

function getVisibleTripsForList() {
  const pendingIds = new Set(getPendingTripInvitations().map((item) => String(item.trip.id)));
  return (state.tripLogs || []).filter((t) => !pendingIds.has(String(t.id)));
}

function getDirectInviteCandidatesForTrip(trip) {
  if (!trip || !trip.bike_id) return [];
  const bike = (state.bikes || []).find((b) => String(b.id) === String(trip.bike_id));
  if (!bike) return [];
  const bikeMembers = getBikeMembersForBike(bike.id);
  const myUid = String(state.user?.id || '').trim();
  const tripOwnerUid = String(trip.user_id || '').trim();
  const seen = new Set([myUid, tripOwnerUid].filter(Boolean));
  const candidates = [];

  const pushCandidate = (uid, email = '', isBikeOwnerFlag = false) => {
    const cleanUid = String(uid || '').trim();
    if (!cleanUid || seen.has(cleanUid)) return;
    seen.add(cleanUid);
    candidates.push({
      userId: cleanUid,
      email: String(email || '').trim(),
      isBikeOwner: isBikeOwnerFlag,
      profile: getProfileDisplay(cleanUid, email),
    });
  };

  if (bike.user_id) {
    pushCandidate(bike.user_id, '', true);
  }
  for (const bm of bikeMembers) {
    pushCandidate(bm.user_id, bm.member_email || bm.user_email || '', false);
  }
  return candidates;
}

function getTripParticipants(trip) {
  if (!trip) return [];
  const list = [];
  const seen = new Set();
  const ownerId = String(trip.user_id || '').trim();
  if (ownerId) {
    seen.add(ownerId);
    list.push({
      user_id: ownerId,
      isOwner: true,
      email:
        state.user?.id && String(state.user.id) === ownerId ? String(state.user.email || '') : '',
    });
  }
  for (const m of getAcceptedTripMembersForTrip(trip.id)) {
    const uid = String(m.user_id || '').trim();
    if (!uid || seen.has(uid)) continue;
    seen.add(uid);
    list.push({
      user_id: uid,
      isOwner: false,
      email: String(m.member_email || m.user_email || '').trim(),
      rowId: m.id,
      created_at: m.created_at,
    });
  }
  if (list.length === 0) {
    list.push({
      user_id: String(state.user?.id || 'local'),
      isOwner: true,
      email: String(state.user?.email || ''),
    });
  }
  return list;
}

function getProfileDisplay(userId, fallbackEmail = '', fallbackName = '') {
  const uid = String(userId || '').trim();
  const prof = uid ? (state.profiles || []).find((p) => String(p.id) === uid) : null;
  const nickname = String(prof?.nickname || '').trim();
  const selfEmail =
    uid && state.user?.id && String(state.user.id) === uid ? String(state.user.email || '').trim() : '';
  const email = String(prof?.email || fallbackEmail || selfEmail || '').trim();
  const emailPrefix = email.includes('@') ? email.split('@')[0].trim() : email;
  const cleanFallbackName = String(fallbackName || '').trim();
  const displayName =
    nickname ||
    cleanFallbackName ||
    emailPrefix ||
    (uid ? `ユーザー (${uid.slice(0, 6)})` : 'メンバー');
  const rawAvatarPath = String(prof?.avatar_url || '').trim();
  const avatarUrl = rawAvatarPath ? getKeyCachedPhotoUrl(rawAvatarPath) : '';
  const initial = (displayName.slice(0, 1) || '?').toUpperCase();
  const avatar_pos_x = Math.max(0, Math.min(100, Math.round(Number(prof?.avatar_pos_x ?? 50))));
  const avatar_pos_y = Math.max(0, Math.min(100, Math.round(Number(prof?.avatar_pos_y ?? 50))));
  const avatar_scale = Math.max(1, Math.min(2.5, Number(prof?.avatar_scale ?? 1) || 1));
  return {
    userId: uid,
    nickname,
    displayName,
    email,
    rawAvatarPath,
    avatarUrl,
    avatar_pos_x,
    avatar_pos_y,
    avatar_scale,
    initial,
    hasNickname: Boolean(nickname),
  };
}

function buildUserAvatarHtml(profile, size = 'sm') {
  const name = String(profile?.displayName || 'ユーザー');
  const avatarUrl = String(profile?.avatarUrl || '');
  const initial = String(profile?.initial || name.slice(0, 1) || '?').toUpperCase();
  if (avatarUrl) {
    return `<span class="user-avatar is-${size}"><img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(name)}" style="${getAvatarImageStyle(profile)}" loading="lazy" /></span>`;
  }
  return `<span class="user-avatar is-${size} is-placeholder" aria-hidden="true">${escapeHtml(initial)}</span>`;
}

function buildAuthorMetaHtml(authorId, fallbackAuthorName = '', fallbackOwnerId = '') {
  const uid = String(authorId || fallbackOwnerId || '').trim();
  const fbName = String(fallbackAuthorName || '').trim();
  if (!uid && !fbName) return '';
  const prof = getProfileDisplay(uid, '', fbName);
  return `
    <span class="trip-author-meta" title="投稿者: ${escapeHtml(prof.displayName)}">
      ${buildUserAvatarHtml(prof, 'xs')}
      <span class="trip-author-name">${escapeHtml(prof.displayName)}</span>
    </span>
  `;
}

function showToast(message, type = 'info') {
  if (!toastRoot) return;
  const el = document.createElement('div');
  el.className = `toast is-${type}`;
  el.textContent = message;
  toastRoot.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 3400);
}

const KEY_IMAGE_CACHE_ROUTE_PREFIX = './__motolog_img_cache__/';
const KEY_IMAGE_PATHS_STORAGE_KEY = 'motolog_cached_key_img_paths_v1';
let snapshotPersistTimer = null;
let cloudSyncPromise = null;

function loadCachedKeyImagePaths() {
  try {
    const raw = localStorage.getItem(KEY_IMAGE_PATHS_STORAGE_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        return new Set(arr.filter((p) => typeof p === 'string' && p.length > 0));
      }
    }
  } catch {
    // ignore
  }
  return new Set();
}

const cachedKeyImagePaths = loadCachedKeyImagePaths();

function saveCachedKeyImagePaths() {
  try {
    localStorage.setItem(KEY_IMAGE_PATHS_STORAGE_KEY, JSON.stringify([...cachedKeyImagePaths].slice(-50)));
  } catch {
    // ignore
  }
}

function isServiceWorkerControlling() {
  return typeof navigator !== 'undefined' && Boolean(navigator.serviceWorker?.controller);
}

function buildKeyImageCacheBaseUrl(storagePath) {
  const clean = String(storagePath || '').trim();
  if (!clean) return '';
  return new URL(
    `${KEY_IMAGE_CACHE_ROUTE_PREFIX}${encodeURIComponent(clean)}`,
    window.location.href
  ).href;
}

/**
 * 主要画像（「車両メイン写真」「旅のヘッダー画像」「プロフィールアイコン」）専用の
 * Service Worker キャッシュ配信 URL を返す（オフライン時はキャッシュから即表示、未キャッシュ時の404も防止）
 */
function getKeyCachedPhotoUrl(path) {
  const raw = String(path || '').trim();
  if (!raw) return '';
  if (raw.startsWith('data:') || raw.startsWith('http://') || raw.startsWith('https://')) {
    return raw;
  }
  const signedUrl = state.photoUrlMap.get(raw) || '';
  if (isServiceWorkerControlling()) {
    const cacheBase = buildKeyImageCacheBaseUrl(raw);
    if (signedUrl) {
      if (!cachedKeyImagePaths.has(raw)) {
        cachedKeyImagePaths.add(raw);
        saveCachedKeyImagePaths();
      }
      return `${cacheBase}?src=${encodeURIComponent(signedUrl)}`;
    }
    if (cachedKeyImagePaths.has(raw)) {
      return cacheBase;
    }
    return '';
  }
  return signedUrl;
}

/**
 * 旅のヘッダー画像（カバー画像最優先・未設定時は先頭スポット写真）を主要画像キャッシュ対象として解決
 */
function getTripHeaderPhotoPath(trip) {
  const { spots, coverMeta } = splitTripSpotsAndExpenses(trip);
  if (coverMeta?.photo_path) {
    return coverMeta.photo_path;
  }
  for (const s of spots) {
    const first = getSpotPhotoPaths(s)[0];
    if (first) return first;
  }
  return '';
}

function collectFriendAvatarPaths(extraPaths = []) {
  const ov = state.friendsOverview || {};
  const rawList = [
    ...(Array.isArray(ov.friends) ? ov.friends.map((f) => f?.avatar_url) : []),
    ...(Array.isArray(ov.incoming_requests) ? ov.incoming_requests.map((r) => r?.user?.avatar_url) : []),
    ...(Array.isArray(ov.outgoing_requests) ? ov.outgoing_requests.map((r) => r?.user?.avatar_url) : []),
    ...(Array.isArray(ov.incoming_invites) ? ov.incoming_invites.map((i) => i?.inviter?.avatar_url) : []),
    ...(Array.isArray(ov.outgoing_invites) ? ov.outgoing_invites.map((i) => i?.invitee?.avatar_url) : []),
    state.friendSearchResult?.user?.avatar_url,
    ...(Array.isArray(extraPaths) ? extraPaths : []),
  ];
  return [...new Set(rawList.filter((p) => typeof p === 'string' && p.trim().length > 0).map((p) => p.trim()))];
}

async function hydrateFriendAvatarUrls(extraPaths = []) {
  const paths = collectFriendAvatarPaths(extraPaths).filter(
    (p) => !p.startsWith('data:') && !p.startsWith('http://') && !p.startsWith('https://') && !state.photoUrlMap.has(p)
  );
  if (paths.length === 0) return false;
  try {
    const resolved = await repo.resolvePhotoUrls(paths);
    let updated = false;
    for (const [k, v] of resolved.entries()) {
      if (v) {
        state.photoUrlMap.set(k, v);
        updated = true;
      }
    }
    if (updated) {
      precacheKeyImagesInSw();
    }
    return updated;
  } catch {
    return false;
  }
}

function precacheKeyImagesInSw() {
  if (!isServiceWorkerControlling() || state.mode !== 'supabase' || !repo.isOnline()) return;
  const entries = [];
  const seen = new Set();
  const pushEntry = (storagePath) => {
    const raw = String(storagePath || '').trim();
    if (!raw || raw.startsWith('data:') || raw.startsWith('http://') || raw.startsWith('https://')) return;
    if (seen.has(raw)) return;
    const signedUrl = state.photoUrlMap.get(raw);
    if (!signedUrl) return;
    seen.add(raw);
    entries.push({
      cacheUrl: buildKeyImageCacheBaseUrl(raw),
      srcUrl: signedUrl,
    });
  };

  // 1. 車両のメイン写真
  for (const b of state.bikes || []) {
    pushEntry(b.photo_url);
  }
  // 2. プロフィールアイコン（自分・共有メンバー・フレンド・申請/招待相手すべて端末に保存）
  for (const p of state.profiles || []) {
    pushEntry(p.avatar_url);
  }
  for (const fp of collectFriendAvatarPaths()) {
    pushEntry(fp);
  }
  // 3. 旅のヘッダー画像（各旅の先頭1枚のみ。タイムラインの大量写真は対象外）
  for (const t of state.tripLogs || []) {
    pushEntry(getTripHeaderPhotoPath(t));
  }

  if (entries.length === 0) return;
  try {
    navigator.serviceWorker.controller.postMessage({
      type: 'PRECACHE_KEY_IMAGES',
      entries: entries.slice(0, 180),
    });
    setTimeout(() => refreshKeyImageCacheStats(), 1200);
  } catch {
    // ignore
  }
}

function refreshKeyImageCacheStats() {
  if (!isServiceWorkerControlling() || typeof MessageChannel === 'undefined') return;
  try {
    const mc = new MessageChannel();
    mc.port1.onmessage = (evt) => {
      if (evt.data && typeof evt.data.count === 'number') {
        state.keyImageCacheStats = { count: evt.data.count, max: evt.data.max || 50 };
        if (Array.isArray(evt.data.paths)) {
          cachedKeyImagePaths.clear();
          for (const p of evt.data.paths) {
            if (typeof p === 'string' && p) cachedKeyImagePaths.add(p);
          }
          saveCachedKeyImagePaths();
        }
        if (state.activeNav === 'settings') {
          const el = document.getElementById('settings-key-image-stats');
          if (el) {
            el.textContent = `${state.keyImageCacheStats.count} / ${state.keyImageCacheStats.max} 枚（車両カバー・旅ヘッダー・プロフィール）`;
          }
        }
      }
    };
    navigator.serviceWorker.controller.postMessage({ type: 'GET_KEY_IMAGE_CACHE_STATS' }, [mc.port2]);
  } catch {
    // ignore
  }
}

/**
 * 現在のステートを IndexedDB へ安全に永続化（デバウンス付き）
 */
function persistCurrentStateToIndexedDb({ immediate = false } = {}) {
  if (state.mode !== 'supabase' || !state.user?.id) return;
  const run = () => {
    const snapshot = {
      settings: state.settings,
      bikes: state.bikes,
      fuelLogs: state.fuelLogs,
      maintenanceLogs: state.maintenanceLogs,
      tripLogs: state.tripLogs,
      bikeMembers: state.bikeMembers,
      profiles: state.profiles,
      tripMembers: state.tripMembers,
      tripTableMissing: state.tripTableMissing,
      sharingTableMissing: state.sharingTableMissing,
      profilesTableMissing: state.profilesTableMissing,
      tripSharingTableMissing: state.tripSharingTableMissing,
    };
    state.localSnapshotUpdatedAt = new Date().toISOString();
    repo.persistLocalSnapshot(snapshot).catch(() => {});
  };
  if (snapshotPersistTimer) {
    clearTimeout(snapshotPersistTimer);
    snapshotPersistTimer = null;
  }
  if (immediate) {
    run();
  } else {
    snapshotPersistTimer = setTimeout(run, 100);
  }
}

/**
 * すべての車両カバー写真・メンテナンス記録・旅スポット・プロフィールの写真URLを解決してキャッシュに格納
 */
async function hydratePhotoUrls() {
  const bikePhotoPaths = state.bikes
    .map((b) => b.photo_url)
    .filter((p) => typeof p === 'string' && p.length > 0);
  const maintPhotoPaths = state.maintenanceLogs.flatMap((l) =>
    Array.isArray(l.photo_paths) ? l.photo_paths : []
  );
  const tripSpotPhotoPaths = state.tripLogs.flatMap((t) => {
    const spots = Array.isArray(t.spots) ? t.spots : [];
    return spots
      .flatMap((s) => [
        s?.photo_path,
        ...(Array.isArray(s?.photo_paths) ? s.photo_paths : []),
      ])
      .filter((p) => typeof p === 'string' && p.length > 0);
  });
  const profileAvatarPaths = (state.profiles || [])
    .map((p) => p?.avatar_url)
    .filter((p) => typeof p === 'string' && p.length > 0);
  const friendAvatarPaths = collectFriendAvatarPaths();
  const showcaseUploadPaths = (state.bikes || []).flatMap((b) => {
    const up = b?.showcase_profile?.uploaded_photos;
    return Array.isArray(up) ? up.map((item) => item?.path).filter((p) => typeof p === 'string' && p.length > 0) : [];
  });
  const allPaths = [
    ...new Set([
      ...bikePhotoPaths,
      ...maintPhotoPaths,
      ...tripSpotPhotoPaths,
      ...profileAvatarPaths,
      ...friendAvatarPaths,
      ...showcaseUploadPaths,
    ]),
  ];
  if (allPaths.length === 0) return;
  const resolved = await repo.resolvePhotoUrls(allPaths);
  for (const [k, v] of resolved.entries()) {
    state.photoUrlMap.set(k, v);
  }
  precacheKeyImagesInSw();
}

function getResolvedPhotoUrl(path) {
  const raw = String(path || '');
  if (!raw) return '';
  return (
    state.photoUrlMap.get(raw) ||
    (raw.startsWith('data:') || raw.startsWith('http://') || raw.startsWith('https://') ? raw : '')
  );
}

/**
 * 一覧カード・マップピン用の軽量サムネイル（480px）URL を優先取得する。
 * 過去写真（_v2.jpg 以外）やサムネイル未生成の場合は 404 を出さずにメイン画像 URL へフォールバックする。
 */
function extractCandidateSignedUrl(rawSrc) {
  const s = String(rawSrc || '').trim();
  if (!s || s.startsWith('data:')) return '';
  try {
    const u = new URL(s, window.location.origin);
    if (u.pathname.includes('/__motolog_img_cache__/')) {
      const inner = u.searchParams.get('src') || '';
      return inner.trim();
    }
    return u.href;
  } catch {
    return s;
  }
}

function findStoragePathForFailedImgSrc(rawSrc) {
  const candidate = extractCandidateSignedUrl(rawSrc);
  if (!candidate) return '';
  const fromRepo = findCachedPathBySignedUrl(candidate);
  if (fromRepo) return fromRepo;
  for (const [p, url] of state.photoUrlMap.entries()) {
    if (url === candidate) return p;
  }
  return '';
}

/**
 * 署名付き URL の失効・400/403/404 読み込みエラー時に、該当パスのキャッシュだけを破棄して
 * 最大 1 回だけ署名付き URL を再発行・再セットする（無限リトライ防止）。
 */
function installSignedImageErrorRecovery() {
  if (typeof document === 'undefined') return;
  document.addEventListener(
    'error',
    async (ev) => {
      const target = ev?.target;
      if (!(target instanceof HTMLImageElement)) return;
      if (state.mode !== 'supabase' || !repo.isOnline()) return;
      if (target.dataset.signedUrlRetried === '1') return;

      const failedSrc = target.currentSrc || target.getAttribute('src') || '';
      const storagePath = findStoragePathForFailedImgSrc(failedSrc);
      if (!storagePath) return;

      target.dataset.signedUrlRetried = '1';
      invalidateSignedUrlCache([storagePath]);
      state.photoUrlMap.delete(storagePath);

      try {
        const refreshed = await repo.resolvePhotoUrls([storagePath], { forceRefresh: true });
        const freshUrl = refreshed.get(storagePath);
        if (freshUrl && freshUrl !== failedSrc && target.isConnected) {
          state.photoUrlMap.set(storagePath, freshUrl);
          target.src = freshUrl;
        }
      } catch {
        // 1回のみ試行し、失敗時はそのまま終了（無限リトライ防止）
      }
    },
    true
  );
}

function getResolvedThumbUrl(path) {
  const raw = String(path || '');
  if (!raw) return '';
  if (raw.startsWith('data:')) {
    return getDemoThumbnailDataUrl(raw) || raw;
  }
  const thumbPath = deriveThumbnailPath(raw);
  if (thumbPath) {
    const thumbUrl = state.photoUrlMap.get(thumbPath);
    if (thumbUrl) return thumbUrl;
  }
  return getResolvedPhotoUrl(raw);
}

function getBikeCoverUrl(bike) {
  const raw = bike?.photo_url || '';
  if (!raw) return '';
  return getKeyCachedPhotoUrl(raw);
}

function rememberSelectedVehicleForCategory(category, bikeId) {
  const cat = normalizeOwnershipCategory(category);
  const id = bikeId ? String(bikeId) : null;
  if (!id) return;
  state.lastSelectedVehicleIdByCategory[cat] = id;
  saveLastSelectedVehiclesByCategory(state.lastSelectedVehicleIdByCategory);
}

function resolveVehicleIdForCategory(category) {
  const cat = normalizeOwnershipCategory(category);
  const list = getVehiclesByOwnership(cat);
  if (list.length === 0) return null;
  const remembered = state.lastSelectedVehicleIdByCategory?.[cat];
  if (remembered && list.some((b) => b.id === remembered)) {
    return remembered;
  }
  return list[0].id;
}

function ensureActiveBikeSelected() {
  const allGarageBikes = getGarageBikes();
  if (allGarageBikes.length === 0) {
    state.activeBikeId = null;
    return;
  }
  let active = allGarageBikes.find((b) => b.id === state.activeBikeId);
  if (!active) {
    const fallbackId =
      resolveVehicleIdForCategory('owned') ||
      resolveVehicleIdForCategory('rental') ||
      resolveVehicleIdForCategory('wishlist');
    active = allGarageBikes.find((b) => b.id === fallbackId) || allGarageBikes[0];
    state.activeBikeId = active.id;
    localStorage.setItem(SELECTED_BIKE_KEY, state.activeBikeId);
  }
  const cat = normalizeOwnershipCategory(active.ownership_type);
  state.garageOwnershipTab = cat;
  rememberSelectedVehicleForCategory(cat, active.id);
}

function applyLoadedDataToState(data) {
  state.settings = data.settings;
  state.bikes = dedupeById(data.bikes);
  state.fuelLogs = dedupeById(data.fuelLogs);
  state.maintenanceLogs = dedupeById(data.maintenanceLogs);
  state.tripLogs = dedupeById(data.tripLogs || []);
  state.bikeMembers = dedupeById(data.bikeMembers || []);
  state.profiles = dedupeById(data.profiles || []);
  state.tripMembers = dedupeById(data.tripMembers || []);
  state.tripTableMissing = Boolean(data.tripTableMissing);
  state.sharingTableMissing = Boolean(data.sharingTableMissing);
  state.profilesTableMissing = Boolean(data.profilesTableMissing);
  state.tripSharingTableMissing = Boolean(data.tripSharingTableMissing);
  state.loadError = null;
  ensureActiveBikeSelected();
  if (state.activeTripId && !state.tripLogs.some((t) => t.id === state.activeTripId)) {
    state.activeTripId = null;
  }
}

async function performLogout() {
  await repo.unsubscribeRealtime();
  if (state.mode === 'supabase') {
    await signOutUser().catch(() => {});
  }
  clearSignedUrlCache();
  cachedKeyImagePaths.clear();
  saveCachedKeyImagePaths();
  state.keyImageCacheStats = null;
  state.photoUrlMap.clear();
  state.feedbackAttachmentUrlMap.clear();
  state.isOwnerAdmin = false;
  state.ownerReceivedFeedbackCount = 0;
  state.myFeedbackReports = [];
  state.feedbackLoaded = false;
  clearLastAuthUser();
  sessionStorage.removeItem(DEMO_MODE_SESSION_KEY);
  state.loadError = null;
  state.user = null;
  state.pendingSyncCount = 0;
  state.screen = 'auth';
  render();
  showToast('ログアウトしました');
}

function requestLogoutWithConfirm() {
  modals.openLogoutConfirmModal({
    isSupabaseMode: state.mode === 'supabase',
    pendingSyncCount: state.pendingSyncCount,
    onConfirmLogout: performLogout,
  });
}

function cleanupRecoveryUrlHash() {
  try {
    const u = new URL(window.location.href);
    u.hash = '';
    if (u.searchParams.get('type') === 'recovery') {
      u.searchParams.delete('type');
    }
    window.history.replaceState({}, document.title, u.pathname + u.search);
  } catch {
    // ignore
  }
}

function openPasswordRecoveryModalIfNeeded(force = false) {
  if (!force && !state.pendingPasswordRecovery) return;
  if (state.passwordRecoveryModalOpen) return;
  state.pendingPasswordRecovery = false;
  state.passwordRecoveryModalOpen = true;
  modals.openNewPasswordModal({
    onSubmitPassword: async (newPassword) => {
      if (state.mode === 'supabase' || isSupabaseConfigured()) {
        await updateUserPassword(newPassword);
      }
      state.passwordRecoveryModalOpen = false;
      cleanupRecoveryUrlHash();
      showToast('新しいパスワードを設定しました', 'success');
    },
  });
  const resetOnce = () => {
    state.passwordRecoveryModalOpen = false;
    cleanupRecoveryUrlHash();
  };
  document.querySelectorAll('[data-modal-close]').forEach((el) => {
    el.addEventListener('click', resetOnce, { once: true });
  });
}

async function ensureSupabaseAuthListener() {
  if (state.authListenerAttached || !repo.isOnline() || !isSupabaseConfigured()) return;
  const client = await getSupabaseClient();
  if (!client) return;
  state.authListenerAttached = true;
  client.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') {
      state.pendingPasswordRecovery = true;
      if (session?.user) {
        state.user = session.user;
        saveLastAuthUser(session.user);
      }
      openPasswordRecoveryModalIfNeeded(true);
      return;
    }
    // 明確なサインアウト時のみ認証画面へ戻す（オフライン時の自動リフレッシュ失敗ではローカル表示を維持）
    if (event === 'SIGNED_OUT' && state.mode === 'supabase' && state.screen === 'app') {
      repo.unsubscribeRealtime();
      clearSignedUrlCache();
      cachedKeyImagePaths.clear();
      saveCachedKeyImagePaths();
      state.keyImageCacheStats = null;
      state.photoUrlMap.clear();
      state.isOwnerAdmin = false;
      state.ownerReceivedFeedbackCount = 0;
      clearLastAuthUser();
      state.user = null;
      state.pendingSyncCount = 0;
      state.screen = 'auth';
      render();
    } else if (session?.user && state.mode === 'supabase') {
      state.user = session.user;
      saveLastAuthUser(session.user);
    }
  });
}

async function flushPendingOfflineQueue({ silent = false, announceSynced = false } = {}) {
  if (state.mode !== 'supabase' || !state.user?.id) {
    return { synced: 0, remaining: 0, failed: 0 };
  }
  const beforeCount = await repo.getPendingOpCount();
  state.pendingSyncCount = beforeCount;
  if (beforeCount === 0 || !repo.isOnline()) {
    updateSyncPillDom();
    return { synced: 0, remaining: beforeCount, failed: 0 };
  }

  state.isSyncingOutbox = true;
  updateSyncPillDom();
  try {
    const res = await repo.flushOfflineQueue();
    state.pendingSyncCount = res.remaining;
    state.isSyncingOutbox = false;
    updateSyncPillDom();
    if (res.synced > 0 && (!silent || announceSynced)) {
      showToast(
        res.remaining > 0
          ? `未同期データ ${res.synced} 件を送信しました（残り ${res.remaining} 件）`
          : `オフライン保存していた ${res.synced} 件の記録をすべて同期しました`,
        'success'
      );
    }
    return res;
  } catch (err) {
    state.isSyncingOutbox = false;
    state.pendingSyncCount = await repo.getPendingOpCount();
    updateSyncPillDom();
    return { synced: 0, remaining: state.pendingSyncCount, failed: 1 };
  }
}

let friendUsernameCheckTimer = null;

async function refreshFriendsOverview({ silent = true, rerender = false } = {}) {
  try {
    const overview = await repo.listFriendsOverview();
    state.friendsOverview = overview;
    state.friendsLoaded = true;
    await hydrateFriendAvatarUrls();
    if (rerender) render();
    return overview;
  } catch (err) {
    if (!silent) {
      showToast(`フレンド情報の取得に失敗しました: ${err?.message || err}`, 'error');
    }
    return state.friendsOverview;
  }
}

async function consumePendingFriendLinkIfAny() {
  let pending = '';
  try {
    pending = sessionStorage.getItem(PENDING_FRIEND_LOOKUP_KEY) || '';
    if (pending) sessionStorage.removeItem(PENDING_FRIEND_LOOKUP_KEY);
  } catch {
    return;
  }
  if (!pending) return;
  state.activeNav = 'settings';
  state.settingsSubView = 'friends';
  state.friendSearchQuery = pending;
  state.friendSearchResult = null;
  state.friendSearchError = '';
  render();
  await runFriendLookup(pending);
}

async function runFriendLookup(rawQuery) {
  const q = String(rawQuery || '').trim();
  state.friendSearchQuery = q;
  state.friendSearchError = '';
  state.friendSearchResult = null;
  if (!q) {
    state.friendSearchError = '検索したい相手のユーザーIDを入力してください。';
    render();
    return;
  }
  state.friendSearchBusy = true;
  render();
  try {
    const res = await repo.lookupFriendByUsername(q);
    state.friendSearchBusy = false;
    if (res?.found && res?.user) {
      state.friendSearchResult = res;
      if (res.user.avatar_url) {
        await hydrateFriendAvatarUrls([res.user.avatar_url]);
      }
    } else if (res?.reason === 'SELF') {
      state.friendSearchError = '自分自身のユーザーIDは検索できません。';
    } else if (res?.reason === 'INVALID_FORMAT') {
      state.friendSearchError = '3〜20文字の半角英数字・_・.（先頭/末尾の.と連続..は不可）で入力してください。';
    } else if (res?.reason === 'MIGRATION_MISSING') {
      state.friendsOverview = { ...state.friendsOverview, missingMigration: true };
      state.friendSearchError = 'フレンド機能の DB マイグレーションが未適用です。';
    } else {
      state.friendSearchError = '該当するユーザーが見つかりませんでした（完全一致で検索します）。';
    }
    render();
  } catch (err) {
    state.friendSearchBusy = false;
    state.friendSearchError = `検索に失敗しました: ${err?.message || err}`;
    render();
  }
}

async function refreshOwnerAdminAndFeedback({ loadMine = false, rerender = false } = {}) {
  try {
    const isOwner = await repo.checkIsOwnerAdmin();
    state.isOwnerAdmin = Boolean(isOwner);
    if (state.isOwnerAdmin) {
      state.ownerReceivedFeedbackCount = await repo.countReceivedFeedbackForOwner();
    } else {
      state.ownerReceivedFeedbackCount = 0;
    }
    if (loadMine || state.activeNav === 'settings') {
      await loadMyFeedbackReports({ rerender: false });
    }
    if (rerender) render();
  } catch {
    // 非必須の運営メタデータ取得失敗ではメイン画面を壊さない
  }
}

async function loadMyFeedbackReports({ rerender = false } = {}) {
  try {
    const res = await repo.listMyFeedbackReports();
    state.feedbackMissingMigration = Boolean(res?.missingMigration);
    state.myFeedbackReports = Array.isArray(res?.reports) ? res.reports : [];
    state.feedbackLoaded = true;
    const attPaths = state.myFeedbackReports
      .map((r) => r.attachment_path)
      .filter((p) => typeof p === 'string' && p.length > 0);
    if (attPaths.length > 0) {
      const resolved = await repo.resolveFeedbackAttachmentUrls(attPaths);
      for (const [k, v] of resolved.entries()) {
        state.feedbackAttachmentUrlMap.set(k, v);
      }
    }
    if (rerender) render();
  } catch {
    // ignore
  }
}

async function syncPolicyAgreementIfNeeded() {
  if (state.mode !== 'supabase' || !state.user?.id || !repo.isOnline()) return;
  const targetVer = APP_CONFIG.POLICY_VERSION || 'v1.0';
  const myProf = (state.profiles || []).find((p) => String(p.id) === String(state.user.id)) || null;
  if (myProf?.agreed_policy_version === targetVer) return;

  const meta = state.user?.user_metadata || {};
  if (meta.agreed_policy_version === targetVer) {
    try {
      const res = await repo.savePolicyAgreement(
        meta.agreed_policy_version,
        meta.agreed_policy_at || new Date().toISOString()
      );
      if (res?.ok && myProf) {
        myProf.agreed_policy_version = res.agreed_policy_version;
        myProf.agreed_policy_at = res.agreed_policy_at;
      }
    } catch {
      // 初回ロードを壊さない
    }
  }
}

function purgeAllLocalDataAfterAccountDeletion() {
  clearSignedUrlCache();
  cachedKeyImagePaths.clear();
  saveCachedKeyImagePaths();
  clearLastAuthUser();
  try {
    sessionStorage.removeItem(DEMO_MODE_SESSION_KEY);
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith('motolog_')) keysToRemove.push(k);
    }
    for (const k of keysToRemove) {
      localStorage.removeItem(k);
    }
  } catch {
    // ignore
  }
  try {
    if (typeof indexedDB !== 'undefined' && typeof indexedDB.deleteDatabase === 'function') {
      indexedDB.deleteDatabase('motolog_offline_db_v1');
    }
  } catch {
    // ignore
  }
  state.keyImageCacheStats = null;
  state.photoUrlMap.clear();
  state.feedbackAttachmentUrlMap.clear();
  state.isOwnerAdmin = false;
  state.ownerReceivedFeedbackCount = 0;
  state.myFeedbackReports = [];
  state.feedbackLoaded = false;
  state.bikes = [];
  state.fuelLogs = [];
  state.maintenanceLogs = [];
  state.tripLogs = [];
  state.profiles = [];
  state.user = null;
  state.pendingSyncCount = 0;
  state.loadError = null;
  state.screen = 'auth';
}

async function openOwnerFeedbackAdminScreen() {
  if (!state.isOwnerAdmin) return;
  try {
    const fetchAllWithUrls = async () => {
      const res = await repo.listAllFeedbackReportsForOwner();
      const reports = Array.isArray(res?.reports) ? res.reports : [];
      const paths = reports
        .map((r) => r.attachment_path)
        .filter((p) => typeof p === 'string' && p.length > 0);
      const urlMap = paths.length > 0 ? await repo.resolveFeedbackAttachmentUrls(paths) : new Map();
      state.ownerReceivedFeedbackCount = reports.filter((r) => r.status === 'received').length;
      return { reports, attachmentUrlMap: urlMap };
    };

    const initial = await fetchAllWithUrls();
    render();

    modals.openOwnerFeedbackAdminModal({
      reports: initial.reports,
      attachmentUrlMap: initial.attachmentUrlMap,
      onOpenLightbox: (url) => {
        lightbox.open([url], 0, 'フィードバック添付画像');
      },
      onRefresh: async () => {
        const refreshed = await fetchAllWithUrls();
        render();
        return refreshed;
      },
      onUpdateReport: async (reportId, { status, ownerReply }) => {
        const updated = await repo.updateFeedbackReportByOwner(reportId, { status, ownerReply });
        // 自分の履歴リスト・オーナー新着バッジ件数を即時同期
        const myIdx = state.myFeedbackReports.findIndex((r) => String(r.id) === String(reportId));
        if (myIdx >= 0 && updated) {
          state.myFeedbackReports[myIdx] = { ...state.myFeedbackReports[myIdx], ...updated };
        }
        state.ownerReceivedFeedbackCount = await repo.countReceivedFeedbackForOwner();
        render();
        showToast('ステータスと返信を保存しました', 'success');
        return updated;
      },
    });
  } catch (err) {
    showToast(`運営管理の読み込みに失敗しました: ${err?.message || err}`, 'error');
  }
}

async function refreshAllData({
  silent = false,
  verifySession = false,
  announceSynced = false,
  ensureRealtime = false,
} = {}) {
  if (state.mode === 'demo') {
    const data = await repo.loadAllData();
    applyLoadedDataToState(data);
    await refreshFriendsOverview({ silent: true });
    await loadMyFeedbackReports({ rerender: false });
    await hydratePhotoUrls();
    render();
    await consumePendingFriendLinkIfAny();
    return;
  }

  // オフライン時はエラーを出さずローカル IndexedDB 状態を維持
  if (!repo.isOnline()) {
    state.realtimeStatus = 'offline';
    state.pendingSyncCount = await repo.getPendingOpCount();
    updateSyncPillDom();
    if (!silent) {
      showToast(
        state.pendingSyncCount > 0
          ? `オフラインです（未同期 ${state.pendingSyncCount} 件を端末内に保護中）`
          : 'オフラインのため端末内のキャッシュを表示中です',
        'warn'
      );
    }
    return;
  }

  if (cloudSyncPromise) {
    return cloudSyncPromise;
  }

  cloudSyncPromise = (async () => {
    try {
      await ensureSupabaseAuthListener();

      if (verifySession) {
        const client = await getSupabaseClient();
        if (!client) {
          state.realtimeStatus = 'offline';
          updateSyncPillDom();
          return;
        }
        const session = await getCurrentSession();
        if (!session?.user) {
          // オンライン確認の結果、明確にセッション切れの場合のみログイン画面へ
          await repo.unsubscribeRealtime();
          clearLastAuthUser();
          state.user = null;
          state.screen = 'auth';
          render();
          showToast('セッションの有効期限が切れました。再度ログインしてください', 'warn');
          return;
        }
        state.user = session.user;
        repo.configure({ mode: 'supabase', user: session.user });
        saveLastAuthUser(session.user);
      }

      // 1. 先にオフライン未同期キューを Supabase へ自動送信（ローカル変更の消失を防止）
      const flushRes = await flushPendingOfflineQueue({ silent, announceSynced });
      if (flushRes.remaining > 0) {
        // まだ未同期が残っている場合はサーバーの古いデータで上書きせずローカルを維持
        updateSyncPillDom();
        return;
      }

      // 2. Supabase から最新データを取得して IndexedDB & 画面を更新（Revalidate）
      const data = await repo.loadAllData();
      applyLoadedDataToState(data);
      persistCurrentStateToIndexedDb({ immediate: true });
      await refreshFriendsOverview({ silent: true });
      await hydratePhotoUrls();
      render();
      // 同意記録の自動同期・オーナー権限／新着フィードバック件数確認は裏側で安全実行
      syncPolicyAgreementIfNeeded().catch(() => {});
      refreshOwnerAdminAndFeedback({
        loadMine: state.activeNav === 'settings',
        rerender: true,
      }).catch(() => {});
      await consumePendingFriendLinkIfAny();

      // 3. Realtime 購読がまだ無ければ接続
      if (ensureRealtime || !repo.realtimeChannel) {
        await repo.subscribeRealtime({
          onChange: (evt) => handleRealtimeEvent(evt),
          onStatus: (status) => {
            state.realtimeStatus = status;
            updateSyncPillDom();
          },
        });
      }
      refreshKeyImageCacheStats();
    } catch (err) {
      if (isLikelyNetworkError(err)) {
        state.realtimeStatus = 'offline';
        state.pendingSyncCount = await repo.getPendingOpCount();
        updateSyncPillDom();
        if (!silent) {
          showToast('通信できないため端末内のキャッシュを表示中です', 'warn');
        }
        return;
      }
      const msg = err?.message || err?.error_description || JSON.stringify(err) || '不明なエラー';
      console.error('[MotoLog] loadAllData failed:', msg, err);
      state.loadError = msg;
      render();
      if (!silent) {
        showToast(`データ読み込みエラー: ${msg}`, 'error');
      }
    } finally {
      cloudSyncPromise = null;
    }
  })();

  return cloudSyncPromise;
}

/**
 * Supabase Realtime の差分イベントをステートに即反映（リロード不要）
 */
async function handleRealtimeEvent(evt) {
  if (evt.eventType === 'DEMO_SYNC') {
    await refreshAllData({ silent: true });
    return;
  }

  const { table, eventType, newRecord, oldRecord } = evt;

  if (table === 'user_settings' && newRecord) {
    const mergedRates = normalizeExchangeRates(
      newRecord.exchange_rates || state.settings.exchange_rates,
      newRecord.ntd_to_jpy_rate ?? state.settings.ntd_to_jpy_rate
    );
    const mergedHomes = normalizeHomeCurrencies(
      newRecord.home_currencies,
      state.settings.home_currencies
    );
    state.settings = {
      ...state.settings,
      ...newRecord,
      exchange_rates: mergedRates,
      ntd_to_jpy_rate: mergedRates.NTD,
      home_currencies: mergedHomes,
    };
    persistCurrentStateToIndexedDb();
    render();
    return;
  }

  if (table === 'profiles') {
    if ((eventType === 'INSERT' || eventType === 'UPDATE') && newRecord) {
      upsertById(state.profiles, newRecord);
    } else if (eventType === 'DELETE' && oldRecord) {
      state.profiles = state.profiles.filter((p) => p.id !== oldRecord.id);
    }
    await hydratePhotoUrls();
    persistCurrentStateToIndexedDb();
    render();
    return;
  }

  if (table === 'trip_members') {
    const affectedUid = newRecord?.user_id || oldRecord?.user_id;
    if (state.user?.id && String(affectedUid) === String(state.user.id)) {
      await refreshAllData({ silent: true });
      return;
    }
    if ((eventType === 'INSERT' || eventType === 'UPDATE') && newRecord) {
      upsertById(state.tripMembers, newRecord);
    } else if (eventType === 'DELETE' && oldRecord) {
      state.tripMembers = state.tripMembers.filter((m) => m.id !== oldRecord.id);
    }
    persistCurrentStateToIndexedDb();
    render();
    return;
  }

  if (table === 'bike_members') {
    const affectedUid = newRecord?.user_id || oldRecord?.user_id;
    if (state.user?.id && String(affectedUid) === String(state.user.id)) {
      // 自分の共有参加・共有解除が発生した場合は権限に連動する車両・記録全体を再同期
      await refreshAllData({ silent: true });
      return;
    }
    if ((eventType === 'INSERT' || eventType === 'UPDATE') && newRecord) {
      upsertById(state.bikeMembers, newRecord);
    } else if (eventType === 'DELETE' && oldRecord) {
      state.bikeMembers = state.bikeMembers.filter((m) => m.id !== oldRecord.id);
    }
    persistCurrentStateToIndexedDb();
    render();
    return;
  }

  const listKey =
    table === 'bikes'
      ? 'bikes'
      : table === 'fuel_logs'
        ? 'fuelLogs'
        : table === 'maintenance_logs'
          ? 'maintenanceLogs'
          : table === 'trip_logs'
            ? 'tripLogs'
            : null;

  if (!listKey) return;

  const list = state[listKey];

  if ((eventType === 'INSERT' || eventType === 'UPDATE') && newRecord) {
    upsertById(list, newRecord);
  } else if (eventType === 'DELETE' && oldRecord) {
    state[listKey] = list.filter((item) => item.id !== oldRecord.id);
    if (table === 'trip_logs' && state.activeTripId === oldRecord.id) {
      state.activeTripId = null;
    }
  }

  if (table === 'bikes') {
    ensureActiveBikeSelected();
    await hydratePhotoUrls();
  }
  if (table === 'maintenance_logs' || table === 'trip_logs' || table === 'profiles') {
    await hydratePhotoUrls();
  }
  // 旅へのダイレクト招待が届いた場合、対象 trip_logs も含めて裏側で最新取得して即通知表示
  if (
    table === 'trip_members' &&
    eventType === 'INSERT' &&
    newRecord &&
    state.user?.id &&
    String(newRecord.user_id) === String(state.user.id) &&
    !state.tripLogs.some((t) => String(t.id) === String(newRecord.trip_id))
  ) {
    refreshAllData({ silent: true }).catch(() => {});
  }

  if (table === 'friendships' || table === 'invitations') {
    refreshFriendsOverview({ silent: true, rerender: true }).catch(() => {});
    return;
  }

  persistCurrentStateToIndexedDb();
  render();
}

function consumePendingSyncDoneToast() {
  try {
    const msg = sessionStorage.getItem(SYNC_DONE_TOAST_KEY);
    if (msg) {
      sessionStorage.removeItem(SYNC_DONE_TOAST_KEY);
      setTimeout(() => showToast(msg, 'success'), 260);
    }
  } catch {
    // ignore
  }
}

/**
 * 設定画面「データを同期」強化版フロー：
 * 1. 未同期のオフライン送信キューを先に Supabase へ送信してデータを保護
 * 2. Service Worker の古いプログラムキャッシュ＆画像キャッシュをクリア＋SW 更新チェック
 * 3. Supabase から最新データを再取得して IndexedDB を更新
 * 4. ページ全体をリロードして最新のプログラムとデータを確実反映＆完了メッセージ表示
 */
async function runFullSyncAndCacheReset() {
  if (state.isManualSyncing) return;

  if (state.mode !== 'supabase') {
    state.isManualSyncing = true;
    render();
    try {
      await refreshAllData();
      showToast('デモデータを最新状態に同期しました', 'success');
    } catch (err) {
      showToast(`同期エラー: ${err.message}`, 'error');
    } finally {
      state.isManualSyncing = false;
      render();
    }
    return;
  }

  if (!repo.isOnline()) {
    showToast(
      state.pendingSyncCount > 0
        ? `オフライン中です（未同期 ${state.pendingSyncCount} 件を端末内に保護中）。電波回復後に実行してください`
        : 'オフラインのためキャッシュ更新できません。オンライン接続後に実行してください',
      'warn'
    );
    return;
  }

  state.isManualSyncing = true;
  render();

  try {
    // 1. 未同期のオフライン送信キューを先に送信してデータ消失を防止
    const pendingBefore = await repo.getPendingOpCount();
    if (pendingBefore > 0) {
      const flushRes = await flushPendingOfflineQueue({ silent: true });
      if (flushRes.remaining > 0) {
        state.isManualSyncing = false;
        showToast(
          `未同期データ ${flushRes.remaining} 件の送信が完了しなかったため、データ保護のためキャッシュ削除を中断しました。通信状態を確認して再試行してください`,
          'error'
        );
        render();
        return;
      }
    }

    // 2. Service Worker のプログラムキャッシュ＆画像キャッシュを全クリア＋SW 更新チェック
    if (typeof caches !== 'undefined') {
      const cacheKeys = await caches.keys();
      await Promise.all(cacheKeys.map((k) => caches.delete(k).catch(() => {})));
    }
    cachedKeyImagePaths.clear();
    saveCachedKeyImagePaths();
    clearSignedUrlCache();
    state.photoUrlMap.clear();
    state.keyImageCacheStats = null;

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) {
          await reg.update().catch(() => {});
          if (reg.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          }
        }
      } catch {
        // ignore SW update error
      }
    }

    // 3. Supabase から最新データを再取得してローカル IndexedDB を最新化
    const latestData = await repo.loadAllData();
    applyLoadedDataToState(latestData);
    persistCurrentStateToIndexedDb({ immediate: true });
    await hydratePhotoUrls();

    // 4. リロード後の完了通知を予約して最新アセットへリロード
    try {
      sessionStorage.setItem(
        SYNC_DONE_TOAST_KEY,
        '最新データの同期とキャッシュ更新が完了しました'
      );
    } catch {
      // ignore
    }
    window.location.reload();
  } catch (err) {
    state.isManualSyncing = false;
    showToast(`同期・キャッシュ更新エラー: ${err.message}`, 'error');
    render();
  }
}

async function enterApp({ mode, user, verifySessionInBackground = false }) {
  state.mode = mode;
  state.user = user || null;
  state.screen = 'app';
  repo.configure({
    mode,
    user,
    onUserChanged: () => {
      cachedKeyImagePaths.clear();
      saveCachedKeyImagePaths();
      state.keyImageCacheStats = null;
      state.photoUrlMap.clear();
      state.feedbackAttachmentUrlMap.clear();
      state.isOwnerAdmin = false;
      state.ownerReceivedFeedbackCount = 0;
      state.myFeedbackReports = [];
      state.feedbackLoaded = false;
    },
    onQueueChange: (count) => {
      state.pendingSyncCount = count;
      updateSyncPillDom();
      persistCurrentStateToIndexedDb();
    },
  });

  if (mode === 'supabase' && user?.id) {
    saveLastAuthUser(user);
    state.pendingSyncCount = await repo.getPendingOpCount();

    // 1. Stale-While-Revalidate: まず IndexedDB のキャッシュを即座に表示（通信待ちゼロ）
    const localSnap = await repo.loadLocalSnapshot();
    if (localSnap) {
      applyLoadedDataToState(localSnap);
      state.localSnapshotUpdatedAt = localSnap.updatedAt || null;
      state.realtimeStatus = repo.isOnline() ? 'connecting' : 'offline';
      render();
      refreshKeyImageCacheStats();
    } else if (!repo.isOnline()) {
      state.realtimeStatus = 'offline';
      render();
    }

    // 2. オンラインであれば裏側で未同期キュー送信＆Supabaseから最新データを取得して画面・IndexedDBを更新
    if (repo.isOnline()) {
      const bgSync = refreshAllData({
        silent: Boolean(localSnap),
        verifySession: verifySessionInBackground,
        announceSynced: true,
        ensureRealtime: true,
      });
      if (!localSnap) {
        await bgSync;
      }
    }
    consumePendingSyncDoneToast();
    return;
  }

  // デモモード
  await refreshAllData();
  consumePendingSyncDoneToast();
  await repo.subscribeRealtime({
    onChange: (evt) => handleRealtimeEvent(evt),
    onStatus: (status) => {
      state.realtimeStatus = status;
      updateSyncPillDom();
    },
  });
}

function updateSyncPillDom() {
  const pill = document.querySelector('.sync-pill');
  if (!pill) return;
  const meta = getSyncPillMeta();
  pill.className = `sync-pill is-${meta.cls}`;
  pill.innerHTML = `<span class="sync-dot"></span><span>${escapeHtml(meta.label)}</span>`;
  pill.setAttribute('title', meta.title || meta.label);
}

function getSyncPillMeta() {
  if (state.mode === 'demo') {
    return { cls: 'demo', label: 'ローカルデモ', title: 'ローカルデモモード' };
  }
  const pending = Number(state.pendingSyncCount) || 0;
  if (state.isSyncingOutbox) {
    return {
      cls: 'connecting',
      label: pending > 0 ? `同期送信中...（残り${pending}件）` : '同期送信中...',
      title: 'オフライン保存した記録を送信しています',
    };
  }
  const isOffline = !repo.isOnline() || state.realtimeStatus === 'offline';
  if (isOffline) {
    if (pending > 0) {
      return {
        cls: 'offline-queued',
        label: `オフライン保存済（未同期${pending}件）`,
        title: 'オンライン復帰時に自動でSupabaseへ送信されます',
      };
    }
    return {
      cls: 'offline',
      label: 'オフライン（ローカル表示）',
      title: '端末内のIndexedDBキャッシュを表示しています',
    };
  }
  if (pending > 0) {
    return {
      cls: 'offline-queued',
      label: `未同期 ${pending}件（タップで同期）`,
      title: 'タップすると未同期データを今すぐ送信します',
    };
  }
  switch (state.realtimeStatus) {
    case 'synced':
      return { cls: 'synced', label: 'リアルタイム同期中', title: 'クラウドとリアルタイム同期中' };
    case 'connecting':
      return { cls: 'connecting', label: '同期接続中...', title: 'Supabase へ接続しています' };
    case 'error':
      return { cls: 'error', label: '再接続待機', title: 'タップして再同期を試行できます' };
    default:
      return { cls: 'connecting', label: '同期準備中', title: '同期を準備しています' };
  }
}

// ============================================================================
// レンダリング
// ============================================================================
function render() {
  syncActiveBikeTheme();
  if (state.screen === 'auth') {
    renderAuthScreen();
    return;
  }
  if (state.screen === 'app') {
    renderMainApp();
  }
}

function renderAuthScreen() {
  const configured = isSupabaseConfigured();
  const loadErr = getSupabaseLoadError();

  appRoot.innerHTML = `
    <div class="auth-screen">
      <div class="auth-hero">
        <img src="./icons/icon-192.png" alt="MotoLog" />
        <div>
          <h1>MotoLog</h1>
          <p>バイク・車の燃費計算＆写真付き整備記録</p>
        </div>
      </div>

      <div class="auth-card">
        ${
          !configured
            ? `
          <div class="auth-notice">
            <strong>Supabase 接続情報が未設定です</strong>
            <span>iPhone・Android 間でリアルタイム同期するには、<code>SETUP.md</code> を参照して <code>config.js</code> に Supabase URL と Anon Key を設定してください。下のボタンから今すぐローカルデモで全機能をお試しいただけます。</span>
          </div>
        `
            : loadErr
              ? `
          <div class="auth-notice">
            <strong>Supabase SDK に接続できません</strong>
            <span>オフラインまたはネットワーク制限中の可能性があります。デモモードで動作確認するか、通信環境を確認してください。</span>
          </div>
        `
              : ''
        }

        <div class="auth-tabs" role="tablist">
          <button type="button" class="auth-tab ${state.authTab === 'signin' ? 'is-active' : ''}" data-auth-tab="signin">ログイン</button>
          <button type="button" class="auth-tab ${state.authTab === 'signup' ? 'is-active' : ''}" data-auth-tab="signup">新規登録</button>
        </div>

        ${
          state.authUrlError
            ? `<div class="form-error" style="margin-bottom:12px;">メール認証リンクエラー: ${escapeHtml(state.authUrlError)}</div>`
            : ''
        }

        ${
          configured && state.authTab === 'signup'
            ? `<div class="auth-hint-box">確認メールのリンクがエラーになる場合は、Supabase ダッシュボードの <strong>Authentication → URL Configuration</strong> に現在のURLを追加するか、<strong>Users</strong> 画面からユーザーを直接作成（Auto Confirm）してください。</div>`
            : ''
        }

        <form id="auth-form" class="form-stack">
          <div class="field">
            <label for="auth-email">メールアドレス</label>
            <input id="auth-email" name="email" type="email" autocomplete="email" required placeholder="rider@example.com" ${!configured ? 'disabled' : ''} />
          </div>
          <div class="field">
            <label for="auth-password">パスワード</label>
            <input id="auth-password" name="password" type="password" autocomplete="${state.authTab === 'signin' ? 'current-password' : 'new-password'}" required minlength="6" placeholder="6文字以上" ${!configured ? 'disabled' : ''} />
          </div>
          ${
            state.authTab === 'signup'
              ? `
            <div class="auth-policy-box">
              <label class="auth-policy-check">
                <input type="checkbox" id="auth-policy-agree" ${state.authPolicyAgreed ? 'checked' : ''} ${!configured ? 'disabled' : ''} />
                <span>
                  <button type="button" class="auth-policy-link" data-open-policy-modal>プライバシーポリシー・利用規約（クローズドβ版 ${escapeHtml(APP_CONFIG.POLICY_VERSION || 'v1.0')}）</button>
                  に同意する
                </span>
              </label>
            </div>
          `
              : `
            <div class="auth-signin-links">
              <button type="button" class="auth-policy-link" id="open-password-reset-btn" ${!configured ? 'disabled' : ''}>パスワードをお忘れですか？</button>
              <button type="button" class="auth-policy-link" data-open-policy-modal>プライバシーポリシー・利用規約（クローズドβ版 ${escapeHtml(APP_CONFIG.POLICY_VERSION || 'v1.0')}）を確認</button>
            </div>
          `
          }
          <div class="form-error" id="auth-error" hidden></div>
          <button type="submit" class="btn btn-primary btn-block" id="auth-submit" ${!configured ? 'disabled' : ''}>
            ${state.authTab === 'signin' ? 'Supabase にログイン' : 'アカウントを作成'}
          </button>
        </form>

        <div class="auth-divider">または</div>

        <button type="button" class="btn btn-dark btn-block" id="start-demo-btn">
          デモモードで試す（バイク・車・レンタルサンプル付き）
        </button>
      </div>
    </div>
  `;

  appRoot.querySelectorAll('[data-auth-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.authTab = btn.getAttribute('data-auth-tab');
      renderAuthScreen();
    });
  });

  const authForm = appRoot.querySelector('#auth-form');
  const errEl = appRoot.querySelector('#auth-error');
  const submitBtn = appRoot.querySelector('#auth-submit');

  appRoot.querySelectorAll('[data-open-policy-modal]').forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      ev.preventDefault();
      modals.openPolicyModal();
    });
  });

  appRoot.querySelector('#open-password-reset-btn')?.addEventListener('click', (ev) => {
    ev.preventDefault();
    const typedEmail = String(appRoot.querySelector('#auth-email')?.value || '').trim();
    modals.openPasswordResetRequestModal({
      defaultEmail: typedEmail,
      onSubmitEmail: async (email) => {
        await sendPasswordResetEmail(email);
      },
    });
  });

  const policyCheckEl = appRoot.querySelector('#auth-policy-agree');
  policyCheckEl?.addEventListener('change', () => {
    state.authPolicyAgreed = Boolean(policyCheckEl.checked);
    if (errEl && state.authPolicyAgreed) errEl.hidden = true;
  });

  authForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    errEl.hidden = true;
    const email = authForm.email.value;
    const password = authForm.password.value;

    if (state.authTab === 'signup' && !policyCheckEl?.checked) {
      errEl.textContent = `アカウント作成にはプライバシーポリシー・利用規約（${APP_CONFIG.POLICY_VERSION || 'v1.0'}）への同意が必要です。`;
      errEl.hidden = false;
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = '処理中...';

    try {
      if (state.authTab === 'signin') {
        const { user } = await signInWithEmail(email, password);
        sessionStorage.removeItem(DEMO_MODE_SESSION_KEY);
        showToast('ログインしました', 'success');
        await enterApp({ mode: 'supabase', user });
      } else {
        const agreedAt = new Date().toISOString();
        const policyVersion = APP_CONFIG.POLICY_VERSION || 'v1.0';
        const { user, session } = await signUpWithEmail(email, password, {
          agreed_policy_version: policyVersion,
          agreed_policy_at: agreedAt,
        });
        if (session && user) {
          sessionStorage.removeItem(DEMO_MODE_SESSION_KEY);
          showToast('アカウントを作成しログインしました', 'success');
          await enterApp({ mode: 'supabase', user });
        } else {
          showToast('確認メールを送信しました。認証後にログインしてください。', 'success');
          state.authTab = 'signin';
          state.authPolicyAgreed = false;
          renderAuthScreen();
        }
      }
    } catch (err) {
      errEl.textContent = err.message || '認証に失敗しました。';
      errEl.hidden = false;
      submitBtn.disabled = false;
      submitBtn.textContent = state.authTab === 'signin' ? 'Supabase にログイン' : 'アカウントを作成';
    }
  });

  appRoot.querySelector('#start-demo-btn')?.addEventListener('click', async () => {
    sessionStorage.setItem(DEMO_MODE_SESSION_KEY, '1');
    await enterApp({ mode: 'demo', user: { id: 'demo-user', email: 'demo@local' } });
    showToast('デモモードで起動しました（多通貨・バイク・車サンプル付き）', 'success');
  });
}

function renderMainApp() {
  // 再描画前に車両チップバーの現在スクロール位置をカテゴリ別に退避
  const prevGarageSwitcher = appRoot.querySelector('.bike-switcher-wrap[data-switcher-scope="garage"]');
  if (prevGarageSwitcher) {
    const prevCat = normalizeOwnershipCategory(
      prevGarageSwitcher.getAttribute('data-switcher-cat') || state.garageOwnershipTab
    );
    state.bikeSwitcherScrollLeftByCategory[prevCat] = prevGarageSwitcher.scrollLeft;
  }

  const syncMeta = getSyncPillMeta();

  let mainContentHtml = '';
  if (state.activeNav === 'garage') {
    mainContentHtml = buildGarageViewHtml();
  } else if (state.activeNav === 'summary') {
    mainContentHtml = buildSummaryViewHtml();
  } else if (state.activeNav === 'trips') {
    mainContentHtml = buildTripsViewHtml();
  } else if (state.activeNav === 'bikes') {
    mainContentHtml = buildBikesManageViewHtml();
  } else if (state.activeNav === 'settings') {
    mainContentHtml = buildSettingsViewHtml();
  }

  const garageTabVehicles = getVehiclesByOwnership(state.garageOwnershipTab);
  const activeBikeForFab =
    garageTabVehicles.find((b) => b.id === state.activeBikeId) || garageTabVehicles[0] || null;
  const isRentalActive = activeBikeForFab?.ownership_type === 'rental';
  const isWishlistActive = activeBikeForFab?.ownership_type === 'wishlist';
  const effectiveBikeTab =
    isWishlistActive
      ? 'showcase'
      : isRentalActive && state.activeBikeTab === 'maintenance'
        ? 'rental'
        : !isRentalActive && state.activeBikeTab === 'rental'
          ? 'maintenance'
          : state.activeBikeTab;

  let showFab = false;
  let fabLabel = '';
  let fabCompact = false;
  if (state.activeNav === 'garage' && state.activeShowcaseGalleryBikeId) {
    if (state.showcaseGalleryFilter === 'all' && !state.showcaseGallerySelectMode) {
      showFab = true;
      fabLabel = '＋ 写真';
      fabCompact = true;
    }
  } else if (
    state.activeNav === 'garage' &&
    Boolean(activeBikeForFab) &&
    !isWishlistActive &&
    effectiveBikeTab !== 'rental'
  ) {
    showFab = true;
    if (effectiveBikeTab === 'showcase' || effectiveBikeTab === 'fuel') {
      fabLabel = '＋ 給油';
      fabCompact = true;
    } else {
      fabLabel = '＋ 整備を記録';
    }
  } else if (state.activeNav === 'trips' && !state.tripTableMissing) {
    const viewingTrip = state.activeTripId
      ? state.tripLogs.find((t) => t.id === state.activeTripId)
      : null;
    if (viewingTrip) {
      if (!state.activeTripAlbumView && state.activeTripDetailTab !== 'map') {
        showFab = true;
        fabLabel =
          state.activeTripDetailTab === 'cost' ? '＋ 費用を追加' : '＋ 写真・スポット';
      }
    } else if (getGarageBikes().length > 0) {
      showFab = true;
      fabLabel = '＋ 旅を記録';
    }
  }

  const loadErrorHtml = state.loadError
    ? `
      <div class="load-error-banner" role="alert">
        <strong>データ読み込みエラー</strong>
        <p class="load-error-msg">${escapeHtml(state.loadError)}</p>
        ${
          /permission denied/i.test(state.loadError)
            ? `<p class="load-error-hint">Supabase の SQL Editor で最新の <code>supabase/schema.sql</code>（<code>GRANT</code> 権限付与を含む）を実行してから「再試行」を押してください。</p>`
            : /schema cache|does not exist/i.test(state.loadError)
              ? `<p class="load-error-hint">テーブルが未作成の可能性があります。Supabase の SQL Editor で <code>supabase/schema.sql</code> を実行してください。</p>`
              : ''
        }
        <div class="load-error-actions">
          <button type="button" class="btn btn-primary btn-sm" id="banner-retry-btn">🔄 再試行</button>
          <button type="button" class="btn btn-secondary btn-sm" id="banner-logout-btn">ログアウト</button>
        </div>
      </div>
    `
    : '';

  appRoot.innerHTML = `
    <header class="app-header">
      <div class="brand-wrap">
        <img class="brand-icon" src="./icons/icon-192.png" alt="MotoLog" />
        <div>
          <h1 class="brand-title">MotoLog</h1>
          <span class="brand-sub">${getNavTitle(state.activeNav)}</span>
        </div>
      </div>
      <button type="button" class="sync-pill is-${syncMeta.cls}" id="header-sync-pill" title="${escapeHtml(syncMeta.title || syncMeta.label)}">
        <span class="sync-dot"></span>
        <span>${escapeHtml(syncMeta.label)}</span>
      </button>
    </header>

    <main class="app-main" id="main-content">
      ${loadErrorHtml}
      ${mainContentHtml}
    </main>

    ${
      showFab
        ? `<button type="button" class="fab-btn ${fabCompact ? 'is-compact-fab' : ''}" id="main-fab-btn">${fabLabel}</button>`
        : ''
    }

    <nav class="bottom-nav" aria-label="メインナビゲーション">
      <button type="button" class="nav-item ${state.activeNav === 'garage' ? 'is-active' : ''}" data-nav="garage">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 17a3 3 0 1 0 6 0a3 3 0 1 0 -6 0"/><path d="M13 17a3 3 0 1 0 6 0a3 3 0 1 0 -6 0"/><path d="M8 17h5l3-7h-6l-2 4"/><path d="M14 7h4l2 3"/></svg>
        <span>記録</span>
      </button>
      <button type="button" class="nav-item ${state.activeNav === 'summary' ? 'is-active' : ''}" data-nav="summary">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 6-7"/></svg>
        <span>サマリー</span>
      </button>
      <button type="button" class="nav-item is-center-tab ${state.activeNav === 'trips' ? 'is-active' : ''}" data-nav="trips">
        <span class="nav-icon-wrap">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l-6 3V6l6-3 6 3 6-3v15l-6 3-6-3z"/><path d="M9 3v15"/><path d="M15 6v15"/></svg>
          ${
            (() => {
              const cnt = getPendingTripInvitations().length;
              return cnt > 0
                ? `<span class="nav-badge-dot" aria-label="旅の招待が${cnt}件届いています">${cnt > 9 ? '9+' : cnt}</span>`
                : '';
            })()
          }
        </span>
        <span>旅・お出かけ</span>
      </button>
      <button type="button" class="nav-item ${state.activeNav === 'bikes' ? 'is-active' : ''}" data-nav="bikes">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M7 9h10M7 13h6"/></svg>
        <span>車両管理</span>
      </button>
      <button type="button" class="nav-item ${state.activeNav === 'settings' ? 'is-active' : ''}" data-nav="settings">
        <span class="nav-icon-wrap">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09c-.66 0-1.25.4-1.51 1z"/></svg>
          ${
            (() => {
              const pendingFriendsCnt = Number(state.friendsOverview?.pending_count || 0);
              const ownerNewFbCnt = state.isOwnerAdmin
                ? Number(state.ownerReceivedFeedbackCount || 0)
                : 0;
              const totalCnt = pendingFriendsCnt + ownerNewFbCnt;
              if (totalCnt <= 0) return '';
              const label = totalCnt > 99 ? '99+' : String(totalCnt);
              return `<span class="nav-badge-dot" aria-label="設定に未確認の通知が${totalCnt}件あります">${label}</span>`;
            })()
          }
        </span>
        <span>設定</span>
      </button>
    </nav>
  `;

  bindMainEvents();

  // 車両チップバーの横スクロール位置をカテゴリ別に復元（画面外にある場合のみ控えめにフォロー）
  const nextGarageSwitcher = appRoot.querySelector('.bike-switcher-wrap[data-switcher-scope="garage"]');
  if (nextGarageSwitcher) {
    const curCat = normalizeOwnershipCategory(
      nextGarageSwitcher.getAttribute('data-switcher-cat') || state.garageOwnershipTab
    );
    const savedLeft = Number(state.bikeSwitcherScrollLeftByCategory[curCat]) || 0;
    nextGarageSwitcher.scrollLeft = savedLeft;

    if (state.shouldEnsureSelectedPillVisible) {
      const activePill = nextGarageSwitcher.querySelector('.bike-pill.is-active');
      if (activePill) {
        const pad = 12;
        const pillLeft = activePill.offsetLeft;
        const pillRight = pillLeft + activePill.offsetWidth;
        const viewLeft = nextGarageSwitcher.scrollLeft;
        const viewRight = viewLeft + nextGarageSwitcher.clientWidth;
        if (pillLeft < viewLeft) {
          nextGarageSwitcher.scrollLeft = Math.max(0, pillLeft - pad);
        } else if (pillRight > viewRight) {
          nextGarageSwitcher.scrollLeft = Math.max(0, pillRight - nextGarageSwitcher.clientWidth + pad);
        }
        state.bikeSwitcherScrollLeftByCategory[curCat] = nextGarageSwitcher.scrollLeft;
      }
      state.shouldEnsureSelectedPillVisible = false;
    }

    nextGarageSwitcher.addEventListener(
      'scroll',
      () => {
        state.bikeSwitcherScrollLeftByCategory[curCat] = nextGarageSwitcher.scrollLeft;
      },
      { passive: true }
    );
  }

  // 旅マップタブ表示時のみ MapLibre GL を遅延ロード＆マウント（それ以外は解放）
  const isMapTabVisible =
    state.activeNav === 'trips' &&
    Boolean(state.activeTripId) &&
    state.activeTripDetailTab === 'map' &&
    !state.activeTripAlbumView;
  const tripMapContainer = document.getElementById('trip-route-map-canvas');
  const tripMapFullscreenContainer = document.getElementById('trip-route-map-fullscreen-canvas');

  if (isMapTabVisible && tripMapContainer) {
    mountActiveTripRouteMap(tripMapContainer);
  } else {
    tripMapController.destroy();
  }

  if (isMapTabVisible && state.tripMapFullscreenOpen && tripMapFullscreenContainer) {
    document.body.classList.add('modal-open');
    document.documentElement.classList.add('modal-open');
    mountFullscreenTripRouteMap(tripMapFullscreenContainer);
  } else {
    state.tripMapTerrainEnabled = false;
    state.tripMapFollowCamera = false;
    state.tripMapTraceIconOverride = null;
    tripMapModalController.destroy();
    const anyOtherModal = Boolean(
      document.querySelector('.modal-root.is-open, .lightbox-overlay.is-open, .cover-crop-overlay')
    );
    if (!anyOtherModal) {
      document.body.classList.remove('modal-open');
      document.documentElement.classList.remove('modal-open');
    }
  }
}

function getNavTitle(nav) {
  switch (nav) {
    case 'garage':
      return 'バイク・車の燃費・整備・レンタル記録';
    case 'summary':
      return '愛車・レンタルの累計コスト・通貨換算';
    case 'trips':
      return '旅・ツーリングの思い出・コスト記録';
    case 'bikes':
      return '登録車両の管理（所有 / レンタル）';
    case 'settings':
      return '為替レート・同期・アカウント';
    default:
      return '';
  }
}

// ============================================================================
// 1. 記録（ガレージ）画面
// ============================================================================
function buildBikeTypeBadgesHtml(bike) {
  const badges = [];
  if (isBikeShared(bike)) {
    badges.push('<span class="hero-badge is-shared">👥 共有中</span>');
  }
  if (bike.vehicle_type === 'car') {
    badges.push('<span class="hero-badge">🚗 車</span>');
  }
  if (bike.cooling_type && bike.vehicle_type !== 'car') {
    const c = getCoolingMeta(bike.cooling_type);
    badges.push(`<span class="hero-badge">${c.icon || ''} ${escapeHtml(c.label)}</span>`);
  }
  if (bike.bike_category) {
    const cat = getBikeCategoryMeta(bike.bike_category);
    badges.push(`<span class="hero-badge">${cat.icon || ''} ${escapeHtml(cat.label)}</span>`);
  }
  return badges.join('');
}

function formatOwnershipPeriodDisplay(bike) {
  if (!bike || bike.ownership_type === 'rental') return '';
  const r = bike.rental_info && typeof bike.rental_info === 'object' ? bike.rental_info : {};
  const startRaw = String(bike.owned_start_date || r.owned_start_date || '').trim();
  const endRaw = String(bike.owned_end_date || r.owned_end_date || '').trim();
  const fmt = (ymd) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
    return m ? `${m[1]}/${Number(m[2])}/${Number(m[3])}` : '';
  };
  const s = fmt(startRaw);
  const e = fmt(endRaw);
  if (!s && !e) return '';
  if (s && e) return `${s}~${e}`;
  if (s) return `${s}~`;
  return `~${e}`;
}

function buildHeroPlateHtml(bike) {
  const plate = (bike?.license_plate || '').trim();
  if (!plate || bike.show_license_plate === false) return '';
  return `
    <div class="hero-plate-row">
      <span class="hero-plate-badge" aria-label="ナンバー">
        <span class="hero-plate-bolt"></span>
        <span>${escapeHtml(plate)}</span>
        <span class="hero-plate-bolt"></span>
      </span>
    </div>
  `;
}

function buildRentalMemoryHeroHtml(stats) {
  const r = stats.rentalSummary;
  const periodStr =
    r.start_date && r.end_date
      ? `${r.start_date.replace(/-/g, '/')} 〜 ${r.end_date.replace(/-/g, '/')}`
      : r.start_date
        ? `${r.start_date.replace(/-/g, '/')} 〜`
        : r.end_date
          ? `〜 ${r.end_date.replace(/-/g, '/')}`
          : '利用日未設定';
  const daysStr = r.days != null ? `（${r.days}日間）` : '';

  return `
    <div class="rental-memory-strip">
      <span class="rental-memory-tag">🔑 RENTAL / 代車メモリ${r.count > 1 ? `（全 ${r.count} 回）` : ''}</span>
      <div class="rental-memory-grid">
        <span>📅 ${escapeHtml(periodStr)}${escapeHtml(daysStr)}</span>
        <span>🛣️ 走行 ${formatNumber(r.distance, 1)} km</span>
      </div>
      ${r.shop_name ? `<div class="rental-memory-shop">📍 ${escapeHtml(r.shop_name)}</div>` : ''}
    </div>
  `;
}

function getThemeDotBackground(theme) {
  if (theme.swatch && theme.swatchEnd) {
    return `linear-gradient(135deg, ${theme.swatch} 0%, ${theme.swatchEnd} 100%)`;
  }
  return theme.swatch || theme.accent;
}

function getSummaryThemeColor(theme) {
  if (theme?.summaryColor) return theme.summaryColor;
  return getThemeDotBackground(theme);
}

function getBikePillThemeConfig(bike) {
  const resolved = resolveBikeTheme(bike);
  return {
    className: `is-finish-${resolved.finish}`,
    styleAttr: buildInlinePillStyleAttr(resolved),
  };
}

function getOrderedVehiclesForPills(bikes = []) {
  const ownedBikes = bikes.filter((b) => b.ownership_type !== 'rental' && b.vehicle_type !== 'car');
  const ownedCars = bikes.filter((b) => b.ownership_type !== 'rental' && b.vehicle_type === 'car');
  const rentals = bikes.filter((b) => b.ownership_type === 'rental');
  return [...ownedBikes, ...ownedCars, ...rentals];
}

function buildGarageViewHtml() {
  if (state.activeShowcaseGalleryBikeId) {
    const galleryBike = state.bikes.find((b) => b.id === state.activeShowcaseGalleryBikeId);
    if (galleryBike) {
      return buildShowcaseGalleryPageHtml(galleryBike);
    }
    state.activeShowcaseGalleryBikeId = null;
  }

  const ownedVehicles = getVehiclesByOwnership('owned');
  const rentalVehicles = getVehiclesByOwnership('rental');
  const wishlistVehicles = getVehiclesByOwnership('wishlist');
  const activeOwnershipTab = normalizeOwnershipCategory(state.garageOwnershipTab);
  const isRentalTab = activeOwnershipTab === 'rental';
  const isWishlistTab = activeOwnershipTab === 'wishlist';
  const tabVehicles = isRentalTab
    ? rentalVehicles
    : isWishlistTab
      ? wishlistVehicles
      : ownedVehicles;

  const ownershipTabsHtml = `
    <div class="summary-ownership-tabs is-3col" role="tablist" aria-label="所有車両・レンタル・気になる車両の切り替え">
      <button type="button" class="summary-ownership-btn ${activeOwnershipTab === 'owned' ? 'is-active' : ''}" data-garage-ownership="owned" role="tab" aria-selected="${activeOwnershipTab === 'owned'}">
        所有車両 (${ownedVehicles.length})
      </button>
      <button type="button" class="summary-ownership-btn ${isRentalTab ? 'is-active' : ''}" data-garage-ownership="rental" role="tab" aria-selected="${isRentalTab}">
        レンタル (${rentalVehicles.length})
      </button>
      <button type="button" class="summary-ownership-btn ${isWishlistTab ? 'is-active' : ''}" data-garage-ownership="wishlist" role="tab" aria-selected="${isWishlistTab}">
        気になる (${wishlistVehicles.length})
      </button>
    </div>
  `;

  if (getGarageBikes().length === 0) {
    return `
      ${ownershipTabsHtml}
      <div class="empty-state">
        <div class="empty-state-icon">🏍️</div>
        <h3>まずは車両を登録しましょう</h3>
        <p>バイク・車ごとに基準通貨（JPY / NTD / USD など6通貨）やカバー画像、レンタル記録を管理できます。</p>
        <button type="button" class="btn btn-primary" data-action="add-bike">＋ 最初の車両を登録</button>
      </div>
    `;
  }

  if (tabVehicles.length === 0) {
    const emptyIcon = isWishlistTab ? '✨' : isRentalTab ? '🔑' : '🏍️';
    const emptyTitle = isWishlistTab
      ? '気になる車両がまだありません'
      : isRentalTab
        ? 'レンタル / 代車がまだありません'
        : '所有車両がまだありません';
    const emptyDesc = isWishlistTab
      ? '購入検討中のバイクや車を登録して、スペックやカラーテーマ・Photo Log を楽しめます。'
      : isRentalTab
        ? '旅行先で借りたバイクや代車を登録すると、燃費や利用日・走行距離を思い出カードとして残せます。'
        : '愛車（バイク・車）を登録すると、燃費計算や整備・消耗品トラッカーを利用できます。';
    const emptyCta = isWishlistTab
      ? '気になる車両を登録'
      : isRentalTab
        ? 'レンタル / 代車を登録'
        : '所有車両を登録';
    return `
      ${ownershipTabsHtml}
      <div class="empty-state">
        <div class="empty-state-icon">${emptyIcon}</div>
        <h3>${emptyTitle}</h3>
        <p>${emptyDesc}</p>
        <button type="button" class="btn btn-primary" data-action="add-bike">＋ ${emptyCta}</button>
      </div>
    `;
  }

  const resolvedIdForTab = resolveVehicleIdForCategory(activeOwnershipTab);
  const activeBike =
    tabVehicles.find((b) => b.id === state.activeBikeId) ||
    tabVehicles.find((b) => b.id === resolvedIdForTab) ||
    tabVehicles[0];
  const stats = calculateBikeStats(activeBike, state.fuelLogs, state.maintenanceLogs, state.tripLogs);
  const isRental = stats.isRental;
  const isWishlist = activeBike.ownership_type === 'wishlist';
  const coverUrl = getBikeCoverUrl(activeBike);
  const plateHtml = !isWishlist ? buildHeroPlateHtml(activeBike) : '';
  const rentalMemoryHtml = isRental && !isWishlist ? buildRentalMemoryHeroHtml(stats) : '';

  const effectiveTab = isWishlist
    ? 'showcase'
    : isRental && state.activeBikeTab === 'maintenance'
      ? 'rental'
      : !isRental && state.activeBikeTab === 'rental'
        ? 'maintenance'
        : state.activeBikeTab;

  const pillsHtml = tabVehicles
    .map((b) => {
      const isSelected = b.id === activeBike.id;
      const pillTheme = getBikePillThemeConfig(b);
      const isEntering = isSelected && state.justActivatedPillKey === `garage:${b.id}`;
      return `
      <button type="button" class="bike-pill is-vehicle-pill ${pillTheme.className} ${isSelected ? 'is-active' : ''} ${isEntering ? 'is-bar-entering' : ''}" data-select-bike="${escapeHtml(b.id)}" style="${pillTheme.styleAttr}">
        <span class="bike-pill-inner">
          <span class="bike-pill-label">${escapeHtml(b.name)}</span>
          <span class="bike-pill-bar-track" aria-hidden="true"><span class="bike-pill-bar"></span></span>
        </span>
      </button>
    `;
    })
    .join('');

  const makerLineText = [activeBike.manufacturer, activeBike.model_year_code]
    .filter((s) => Boolean((s || '').trim()))
    .join(' • ');

  const tabBodyHtml =
    effectiveTab === 'showcase'
      ? buildShowcaseTabHtml(activeBike, stats)
      : effectiveTab === 'fuel'
        ? buildFuelTabHtml(activeBike, stats)
        : effectiveTab === 'rental'
          ? buildRentalTabHtml(activeBike, stats)
          : buildMaintenanceTabHtml(activeBike, stats);

  const urgentDeadlineHtml =
    !isRental && !isWishlist && stats.urgentDeadlines.length > 0
      ? `
      <button type="button" class="urgent-deadline-strip ${stats.urgentDeadlines.some((d) => d.countdown.status === 'expired') ? 'is-expired' : ''}" data-jump-deadlines>
        <span class="urgent-deadline-text">
          ⚠️ ${escapeHtml(stats.urgentDeadlines[0].name)}：<strong>${escapeHtml(stats.urgentDeadlines[0].countdown.label)}</strong>
          ${stats.urgentDeadlines.length > 1 ? `（他${stats.urgentDeadlines.length - 1}件）` : ''}
        </span>
        <span class="urgent-deadline-cta">確認 ›</span>
      </button>
    `
      : '';

  const heroOdoLabel = isRental ? '走行距離' : 'ODO';
  const heroOdoValue = isRental ? stats.rentalSummary.distance : stats.latestOdometer;
  const ownedPeriodText = !isWishlist ? formatOwnershipPeriodDisplay(activeBike) : '';
  const heroOdoBlockHtml = !isWishlist
    ? `
            <div class="bike-hero-odo">
              <span class="bike-hero-odo-label">${heroOdoLabel}</span>
              <div class="bike-hero-odo-val">${formatNumber(heroOdoValue, 1)} <small>km</small></div>
              ${ownedPeriodText ? `<div class="bike-hero-period">${escapeHtml(ownedPeriodText)}</div>` : ''}
            </div>
    `
    : '';

  const heroMetaBadgesHtml =
    activeBike.displacement_cc || activeBike.default_fuel_type
      ? `
              <div class="bike-hero-badges">
                ${activeBike.displacement_cc ? `<span class="hero-badge">${formatNumber(activeBike.displacement_cc)} cc</span>` : ''}
                ${activeBike.default_fuel_type ? `<span class="hero-badge">⛽ ${escapeHtml(activeBike.default_fuel_type)}</span>` : ''}
              </div>
      `
      : '';

  const inlinePlateHtml = !isRental ? plateHtml : '';
  const belowRentalPlateHtml = isRental ? plateHtml : '';

  const heroSectionHtml = coverUrl
    ? `
      <section class="bike-hero-banner" aria-label="選択中の車両カバー">
        <img class="bike-hero-banner-img" src="${escapeHtml(coverUrl)}" alt="${escapeHtml(activeBike.name)}" style="${getCoverImageStyle(activeBike)}" />
        <div class="bike-hero-banner-scrim"></div>
        <div class="bike-hero-banner-actions">
          <button type="button" class="hero-action-chip" data-zoom-bike-cover="${escapeHtml(activeBike.id)}" aria-label="カバー画像を拡大">🔍 拡大</button>
          <button type="button" class="hero-action-chip" data-edit-bike="${escapeHtml(activeBike.id)}" aria-label="車両とカバー画像を編集">📷 写真調整・編集</button>
        </div>
        <div class="bike-hero-banner-content">
          <div class="bike-hero-top">
            <div class="bike-hero-left">
              ${makerLineText ? `<div class="bike-hero-maker">${escapeHtml(makerLineText)}</div>` : ''}
              <h2 class="bike-hero-name">${escapeHtml(activeBike.name)}</h2>
              ${heroMetaBadgesHtml}
              ${inlinePlateHtml}
            </div>
            ${heroOdoBlockHtml}
          </div>
          ${rentalMemoryHtml}
          ${belowRentalPlateHtml}
          ${activeBike.memo ? `<p class="bike-hero-memo">${escapeHtml(activeBike.memo)}</p>` : ''}
        </div>
      </section>
    `
    : `
      <section class="bike-hero-card">
        <div class="bike-hero-top">
          <div class="bike-hero-left">
            ${makerLineText ? `<div class="bike-hero-maker">${escapeHtml(makerLineText)}</div>` : ''}
            <h2 class="bike-hero-name">${escapeHtml(activeBike.name)}</h2>
            ${heroMetaBadgesHtml}
            ${inlinePlateHtml}
          </div>
          ${heroOdoBlockHtml}
        </div>
        ${rentalMemoryHtml}
        ${belowRentalPlateHtml}
        ${activeBike.memo ? `<p class="bike-hero-memo">${escapeHtml(activeBike.memo)}</p>` : ''}
        <div class="bike-hero-footer">
          <button type="button" class="hero-add-photo-btn" data-edit-bike="${escapeHtml(activeBike.id)}">📷 カバー画像を設定</button>
        </div>
      </section>
    `;

  const secondTabHtml = isRental
    ? `
      <button type="button" class="sub-tab-btn ${effectiveTab === 'rental' ? 'is-active' : ''}" data-bike-tab="rental" role="tab" aria-selected="${effectiveTab === 'rental'}">
        <span class="sub-tab-label"><span>レンタル</span></span>
      </button>
    `
    : `
      <button type="button" class="sub-tab-btn ${effectiveTab === 'maintenance' ? 'is-active' : ''}" data-bike-tab="maintenance" role="tab" aria-selected="${effectiveTab === 'maintenance'}">
        <span class="sub-tab-label"><span>メンテナンス</span></span>
        <span class="tab-count">${stats.maintLogsDesc.length}</span>
      </button>
    `;

  const subTabsHtml = !isWishlist
    ? `
    <div class="sub-tabs is-3col" role="tablist" aria-label="記録種別タブ">
      <button type="button" class="sub-tab-btn ${effectiveTab === 'showcase' ? 'is-active' : ''}" data-bike-tab="showcase" role="tab" aria-selected="${effectiveTab === 'showcase'}">
        <span class="sub-tab-label"><span>${isRental ? '車両' : '愛車'}</span></span>
      </button>
      <button type="button" class="sub-tab-btn ${effectiveTab === 'fuel' ? 'is-active' : ''}" data-bike-tab="fuel" role="tab" aria-selected="${effectiveTab === 'fuel'}">
        <span class="sub-tab-label"><span>燃費記録</span></span>
        <span class="tab-count">${stats.fuelLogsDesc.length}</span>
      </button>
      ${secondTabHtml}
    </div>
  `
    : '';

  return `
    ${ownershipTabsHtml}
    <div class="bike-switcher-wrap" data-switcher-scope="garage" data-switcher-cat="${escapeHtml(activeOwnershipTab)}" aria-label="車両切り替え">
      ${pillsHtml}
      <button type="button" class="bike-pill bike-pill-add" data-action="add-bike">＋ 追加</button>
    </div>

    ${heroSectionHtml}
    ${urgentDeadlineHtml}
    ${subTabsHtml}

    ${tabBodyHtml}
  `;
}

/**
 * 画像URL / Storageパス / DataURL から重複排除用の正規化キーを生成する
 * - Supabase 署名付きURL（/storage/v1/object/sign/<bucket>/<path>?token=...）と相対パスを同一キーへ正規化
 * - 一般URLはクエリ・ハッシュ・末尾スラッシュを除去して正規化
 */
function normalizePhotoDedupKey(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.startsWith('data:')) {
    return s;
  }
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      const storageMatch = u.pathname.match(
        /\/storage\/v1\/object\/(?:public|sign|authenticated)\/[^/]+\/(.+)$/i
      );
      if (storageMatch && storageMatch[1]) {
        return decodeURIComponent(storageMatch[1]).replace(/^\/+|\/+$/g, '');
      }
      return `${u.origin}${u.pathname.replace(/\/+$/g, '')}`;
    } catch {
      return s.split(/[?#]/)[0].replace(/\/+$/g, '');
    }
  }
  const stripped = s.split(/[?#]/)[0];
  try {
    return decodeURIComponent(stripped).replace(/^\/+|\/+$/g, '');
  } catch {
    return stripped.replace(/^\/+|\/+$/g, '');
  }
}

/**
 * 車両に紐づく全写真（愛車専用アップロード / 旅 / メンテナンス / カバー）を収集する
 * - URL・Storageパス・実体データキーで厳密に重複排除し、重複時は旅名・日付・詳細キャプションが充実した方を優先統合
 * - 相棒ヒストリーの「思い出の写真数」・ミニ展示棚・陳列室・編集モーダル候補で共通利用
 */
function collectBikeShowcasePhotos(bike) {
  if (!bike) return [];
  const photos = [];
  const byKey = new Map();
  const genericCaptions = new Set([
    '',
    'ベストショット',
    '旅の写真',
    '旅のカバー写真',
    '整備写真',
    String(bike.name || '').trim(),
    `${String(bike.name || '').trim()} カバー写真`,
  ]);

  const calcMetaScore = (item) => {
    let score = 0;
    if (item.source === 'trip') score += 3;
    if (item.tripTitle) score += 4;
    if (item.date) score += 2;
    if (item.caption && !genericCaptions.has(item.caption)) score += 2;
    return score;
  };

  const pushPhoto = ({
    id,
    path = '',
    url,
    caption = '',
    date = '',
    source = 'other',
    tripTitle = '',
    maintenanceLogId = null,
    uploadedEntryId = null,
  }) => {
    const cleanId = String(id || '').trim();
    const cleanPath = String(path || cleanId).trim();
    const cleanUrl = String(url || '').trim();
    if (!cleanId || !cleanUrl) return;

    const cleanCaption = String(caption || '').trim();
    const cleanDate = String(date || '').trim();
    const cleanTripTitle = String(tripTitle || '').trim();

    const keys = [
      ...new Set(
        [
          normalizePhotoDedupKey(cleanId),
          normalizePhotoDedupKey(cleanPath),
          normalizePhotoDedupKey(cleanUrl),
        ].filter(Boolean)
      ),
    ];

    let existing = null;
    for (const k of keys) {
      if (byKey.has(k)) {
        existing = byKey.get(k);
        break;
      }
    }

    if (existing) {
      if (!existing.aliasIds.includes(cleanId)) existing.aliasIds.push(cleanId);
      if (cleanPath && !existing.aliasIds.includes(cleanPath)) existing.aliasIds.push(cleanPath);
      for (const k of keys) byKey.set(k, existing);

      const candidate = {
        source,
        tripTitle: cleanTripTitle,
        date: cleanDate,
        caption: cleanCaption,
      };
      const existingScore = calcMetaScore(existing);
      const candidateScore = calcMetaScore(candidate);

      if (source === 'trip') existing.source = 'trip';
      if (source === 'cover') existing.isCover = true;
      if (uploadedEntryId && !existing.uploadedEntryId) existing.uploadedEntryId = uploadedEntryId;
      if (maintenanceLogId && !existing.maintenanceLogId) existing.maintenanceLogId = maintenanceLogId;

      if (!existing.tripTitle && cleanTripTitle) existing.tripTitle = cleanTripTitle;
      if (!existing.date && cleanDate) existing.date = cleanDate;
      if (candidateScore > existingScore) {
        if (cleanTripTitle) existing.tripTitle = cleanTripTitle;
        if (cleanDate) existing.date = cleanDate;
        if (cleanCaption && !genericCaptions.has(cleanCaption)) {
          existing.caption = cleanCaption;
        }
      } else if (
        (!existing.caption || genericCaptions.has(existing.caption)) &&
        cleanCaption &&
        !genericCaptions.has(cleanCaption)
      ) {
        existing.caption = cleanCaption;
      }

      existing.deletable = existing.source !== 'trip' && existing.source !== 'cover' && !existing.isCover;
      return;
    }

    const entry = {
      id: cleanId,
      aliasIds: cleanPath && cleanPath !== cleanId ? [cleanId, cleanPath] : [cleanId],
      dedupKey: keys[0] || cleanId,
      path: cleanPath,
      url: cleanUrl,
      caption: cleanCaption,
      date: cleanDate,
      source,
      tripTitle: cleanTripTitle,
      maintenanceLogId,
      uploadedEntryId,
      isCover: source === 'cover',
      deletable: source !== 'trip' && source !== 'cover',
    };
    photos.push(entry);
    for (const k of keys) byKey.set(k, entry);
  };

  // 1. 陳列室から直接アップロードした愛車専用ショット
  const profile = normalizeShowcaseProfile(bike?.showcase_profile || {});
  for (const up of profile.uploaded_photos || []) {
    pushPhoto({
      id: up.id || up.path,
      path: up.path,
      url: getResolvedPhotoUrl(up.path),
      thumbUrl: getResolvedThumbUrl(up.path),
      caption: up.caption || bike.name || 'ベストショット',
      date: up.date || '',
      source: 'uploaded',
      uploadedEntryId: up.id || up.path,
    });
  }

  // 2. この車両の旅写真（スポット写真 → カバー写真の順に収集し、重複はメタ情報充実側へ1枚統合）
  const bikeTrips = state.tripLogs
    .filter((t) => t.bike_id === bike.id)
    .sort((a, b) => String(b.start_date || '').localeCompare(String(a.start_date || '')));
  for (const trip of bikeTrips) {
    const { spots, coverMeta } = splitTripSpotsAndExpenses(trip);
    const tripDate = String(trip.start_date || '').trim();
    for (const sp of spots) {
      for (const p of getSpotPhotoPaths(sp)) {
        pushPhoto({
          id: p,
          path: p,
          url: getResolvedPhotoUrl(p),
          thumbUrl: getResolvedThumbUrl(p),
          caption: sp.place_name || sp.memo || trip.title || '旅の写真',
          date: tripDate,
          source: 'trip',
          tripTitle: trip.title || '',
        });
      }
    }
    if (coverMeta?.photo_path) {
      pushPhoto({
        id: coverMeta.photo_path,
        path: coverMeta.photo_path,
        url: getKeyCachedPhotoUrl(coverMeta.photo_path) || getResolvedPhotoUrl(coverMeta.photo_path),
        thumbUrl: getResolvedThumbUrl(coverMeta.photo_path),
        caption: trip.title || '旅のカバー写真',
        date: tripDate,
        source: 'trip',
        tripTitle: trip.title || '',
      });
    }
  }

  // 3. この車両のメンテナンス写真
  const bikeMaints = state.maintenanceLogs.filter((m) => m.bike_id === bike.id);
  for (const m of bikeMaints) {
    const paths = Array.isArray(m.photo_paths)
      ? m.photo_paths
      : Array.isArray(m.photo_urls)
        ? m.photo_urls
        : [];
    const mDate = String(m.recorded_at || '').slice(0, 10);
    for (const p of paths) {
      pushPhoto({
        id: p,
        path: p,
        url: getResolvedPhotoUrl(p),
        thumbUrl: getResolvedThumbUrl(p),
        caption: m.details || '整備写真',
        date: mDate,
        source: 'maintenance',
        maintenanceLogId: m.id,
      });
    }
  }

  // 4. 車両のカバー画像（設定されている場合）
  if (bike.photo_url) {
    const coverUrl = getBikeCoverUrl(bike);
    if (coverUrl) {
      pushPhoto({
        id: bike.photo_url,
        path: bike.photo_url,
        url: coverUrl,
        caption: `${bike.name} カバー写真`,
        date: bike.owned_start_date || '',
        source: 'cover',
      });
    }
  }

  // 5. Photo Log 上で編集・上書きされた撮影日（photo_dates）を反映
  const customDates = profile.photo_dates || {};
  if (Object.keys(customDates).length > 0) {
    for (const ph of photos) {
      const candidates = [ph.id, ph.dedupKey, ...(ph.aliasIds || [])].filter(Boolean);
      for (const k of candidates) {
        if (customDates[k]) {
          ph.date = customDates[k];
          break;
        }
      }
    }
  }

  return photos;
}

function sortShowcasePhotosByDateDesc(photos) {
  return photos
    .map((ph, idx) => ({ ph, idx }))
    .sort((a, b) => {
      const da = a.ph.date || '';
      const db = b.ph.date || '';
      if (da !== db) {
        if (!da) return 1;
        if (!db) return -1;
        return db.localeCompare(da);
      }
      return a.idx - b.idx;
    })
    .map((item) => item.ph);
}

function groupShowcasePhotosByDate(sortedPhotos) {
  const groups = [];
  const map = new Map();
  for (const ph of sortedPhotos) {
    const dateKey = ph.date || '__nodate__';
    let g = map.get(dateKey);
    if (!g) {
      g = { key: dateKey, isPinnedGroup: false, photos: [] };
      map.set(dateKey, g);
      groups.push(g);
    }
    g.photos.push(ph);
  }
  return groups;
}

/**
 * 車両のベストショット・固定（最大3枚）・展示棚（最大3枚）・日付グループを解決する共通ヘルパー
 */
function resolveShowcaseGalleryData(bike) {
  const profile = normalizeShowcaseProfile(bike?.showcase_profile || {});
  const allPhotos = collectBikeShowcasePhotos(bike);
  const photoById = new Map();
  const idLookup = new Map();

  for (const ph of allPhotos) {
    photoById.set(ph.id, ph);
    idLookup.set(ph.id, ph);
    for (const alias of ph.aliasIds || []) {
      if (!idLookup.has(alias)) idLookup.set(alias, ph);
    }
    if (ph.dedupKey && !idLookup.has(ph.dedupKey)) {
      idLookup.set(ph.dedupKey, ph);
    }
  }

  const resolveStoredId = (rawId) => {
    const s = String(rawId || '').trim();
    if (!s) return null;
    return idLookup.get(s) || idLookup.get(normalizePhotoDedupKey(s)) || null;
  };

  const starredIds = [];
  const starredSet = new Set();
  for (const rawId of profile.showcase_photo_ids || []) {
    const found = resolveStoredId(rawId);
    if (found && !starredSet.has(found.id)) {
      starredSet.add(found.id);
      starredIds.push(found.id);
    }
  }

  const pinnedIds = [];
  const pinnedSet = new Set();
  for (const rawId of profile.pinned_photo_ids || []) {
    const found = resolveStoredId(rawId);
    if (found && starredSet.has(found.id) && !pinnedSet.has(found.id) && pinnedIds.length < 3) {
      pinnedSet.add(found.id);
      pinnedIds.push(found.id);
    }
  }

  const pinnedPhotos = pinnedIds.map((id) => photoById.get(id)).filter(Boolean);
  const unpinnedStarredRaw = starredIds
    .filter((id) => !pinnedSet.has(id))
    .map((id) => photoById.get(id))
    .filter(Boolean);
  const unpinnedStarredSorted = sortShowcasePhotosByDateDesc(unpinnedStarredRaw);

  // 愛車タブのミニ展示棚（最大3枚）：固定された写真を最優先し、不足分を通常のベストショット順で補完
  const shelfPhotos = [...pinnedPhotos, ...unpinnedStarredRaw].slice(0, 3);

  // ベストショットタブ：固定写真を先頭ブロックに、残りを日付降順の同日程グループで表示
  const bestShotGroups = [];
  if (pinnedPhotos.length > 0) {
    bestShotGroups.push({ key: '__pinned__', isPinnedGroup: true, photos: pinnedPhotos });
  }
  bestShotGroups.push(...groupShowcasePhotosByDate(unpinnedStarredSorted));
  const orderedBestShots = bestShotGroups.flatMap((g) => g.photos);

  // すべての写真タブ：日付降順の同日程グループ
  const allPhotosSorted = sortShowcasePhotosByDateDesc(allPhotos);
  const allGroups = groupShowcasePhotosByDate(allPhotosSorted);

  return {
    profile,
    allPhotos,
    allPhotosSorted,
    allGroups,
    starredIds,
    starredSet,
    pinnedIds,
    pinnedSet,
    pinnedPhotos,
    orderedBestShots,
    bestShotGroups,
    shelfPhotos,
  };
}

function getShowcasePhotoPosition(profile, ph) {
  const map = profile?.photo_positions;
  if (!map || typeof map !== 'object' || !ph) {
    return { x: 50, y: 50, scale: 1 };
  }
  const candidates = [ph.id, ph.dedupKey, ...(ph.aliasIds || [])].filter(Boolean);
  for (const key of candidates) {
    const pos = map[key];
    if (pos && typeof pos === 'object') {
      const x = Number(pos.x);
      const y = Number(pos.y);
      const s = Number(pos.scale);
      return {
        x: Number.isFinite(x) ? Math.max(0, Math.min(100, Math.round(x))) : 50,
        y: Number.isFinite(y) ? Math.max(0, Math.min(100, Math.round(y))) : 50,
        scale: Number.isFinite(s) ? Math.max(1, Math.min(2.5, Number(s.toFixed(2)))) : 1,
      };
    }
  }
  return { x: 50, y: 50, scale: 1 };
}

function buildShowcasePhotoImgStyle(pos) {
  if (!pos) return '';
  const x = Number.isFinite(Number(pos.x)) ? Math.max(0, Math.min(100, Math.round(Number(pos.x)))) : 50;
  const y = Number.isFinite(Number(pos.y)) ? Math.max(0, Math.min(100, Math.round(Number(pos.y)))) : 50;
  const s = Number.isFinite(Number(pos.scale))
    ? Math.max(1, Math.min(2.5, Number(Number(pos.scale).toFixed(2))))
    : 1;
  return `object-position: ${x}% ${y}%; transform: scale(${s}); transform-origin: ${x}% ${y}%;`;
}

/**
 * 記録画面「愛車」ショーケースタブのHTMLを生成
 * - 未入力の項目・空セクションは表示せず、登録済み枠だけを綺麗に詰めて表示
 */
function buildShowcaseTabHtml(bike, stats) {
  const profile = normalizeShowcaseProfile(bike?.showcase_profile || {});
  const isRental = stats.isRental;
  const specs = profile.specs;
  const dispCc = specs.displacement_cc ?? (bike?.displacement_cc ? Number(bike.displacement_cc) : null);
  const hasPower = specs.max_power_ps != null && specs.max_power_ps > 0;
  const hasTorque = specs.max_torque_nm != null && specs.max_torque_nm > 0;
  const hasWeight = specs.weight_kg != null && specs.weight_kg > 0;
  const pwrVal = hasPower && hasWeight ? specs.weight_kg / specs.max_power_ps : null;

  const bikeTrips = state.tripLogs
    .filter((t) => t.bike_id === bike.id)
    .sort((a, b) => String(b.start_date || '').localeCompare(String(a.start_date || '')));
  const galleryData = resolveShowcaseGalleryData(bike);
  const candidatePhotos = galleryData.allPhotos;
  const shelfPhotos = galleryData.shelfPhotos;

  // 相棒ヒストリー自動集計
  const historyDistance = isRental
    ? Math.max(0, Number(stats.rentalSummary?.distance) || 0)
    : Math.max(
        0,
        Number(stats.totalDistance) ||
          Math.max(0, (Number(stats.latestOdometer) || 0) - (Number(bike.initial_odometer) || 0))
      );
  const bestFuelVal = (() => {
    let best = null;
    for (const log of stats.fuelLogsDesc || []) {
      if (log.calcStatus === 'calculated' && Number(log.kmPerLiter) > 0) {
        if (best == null || log.kmPerLiter > best) best = log.kmPerLiter;
      }
    }
    if (best == null && stats.avgKmPerLiter != null && stats.avgKmPerLiter > 0) {
      best = stats.avgKmPerLiter;
    }
    return best;
  })();

  const deliveryDate = !isRental ? profile.delivery_date || bike.owned_start_date || '' : '';
  const ownedEndDate = !isRental ? bike.owned_end_date || '' : '';
  let partnerBadgeHtml = '';
  if (!isRental && /^\d{4}-\d{2}-\d{2}$/.test(deliveryDate)) {
    const [sy, sm, sd] = deliveryDate.split('-').map(Number);
    const startUtc = Date.UTC(sy, sm - 1, sd);
    let endUtc = Date.now();
    if (/^\d{4}-\d{2}-\d{2}$/.test(ownedEndDate)) {
      const [ey, em, ed] = ownedEndDate.split('-').map(Number);
      endUtc = Date.UTC(ey, em - 1, ed);
    } else {
      const now = new Date();
      endUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    }
    const days = Math.max(0, Math.floor((endUtc - startUtc) / 86400000));
    const dateLabel = deliveryDate.replace(/-/g, '/');
    partnerBadgeHtml = ownedEndDate
      ? `<span class="showcase-days-badge">所有期間 <strong>${formatNumber(days)}日</strong> <small>(${escapeHtml(dateLabel)}〜${escapeHtml(ownedEndDate.replace(/-/g, '/'))})</small></span>`
      : `<span class="showcase-days-badge">納車から <strong>${formatNumber(days)}日</strong> <small>(${escapeHtml(dateLabel)}〜)</small></span>`;
  } else if (isRental && bike.rental_info?.start_date) {
    const rStart = String(bike.rental_info.start_date).replace(/-/g, '/');
    const rEnd = bike.rental_info.end_date ? String(bike.rental_info.end_date).replace(/-/g, '/') : '';
    partnerBadgeHtml = `<span class="showcase-days-badge">乗車期間 <strong>${escapeHtml(rStart)}${rEnd && rEnd !== rStart ? ` 〜 ${escapeHtml(rEnd)}` : ''}</strong></span>`;
  }

  const hasProfileEntry = hasShowcaseProfileData(profile);
  const showSpecsCard =
    Boolean(specs.engine_type) ||
    Boolean(specs.transmission) ||
    Boolean(specs.drive_type) ||
    Boolean(specs.drivetrain) ||
    hasPower ||
    hasTorque ||
    hasWeight ||
    specs.signature_tags.length > 0 ||
    specs.feature_tags.length > 0 ||
    (hasProfileEntry && dispCc != null);
  const isWishlistBike = bike?.ownership_type === 'wishlist';
  const showHistoryCard =
    !isWishlistBike &&
    (Boolean(partnerBadgeHtml) ||
      historyDistance > 0 ||
      bikeTrips.length > 0 ||
      bestFuelVal != null ||
      candidatePhotos.length > 0);
  const showPartsCard = profile.custom_parts.length > 0;
  const showBestShotsCard = shelfPhotos.length > 0;
  const showTripsCard = !isWishlistBike && bikeTrips.length > 0;
  const showNotesCard = Boolean(profile.notes);

  // ① スペック & 機構カード（下段は最高出力｜最大トルク｜車両重量の最大3列、排気量は上部ヘッダー帯へ）
  const specsGridItems = [];
  if (hasPower) {
    specsGridItems.push({
      label: '最高出力',
      value: `${formatNumber(specs.max_power_ps, Number.isInteger(specs.max_power_ps) ? 0 : 1)}`,
      unit: 'PS',
      sub: specs.max_power_rpm ? `/ ${formatNumber(specs.max_power_rpm)} rpm` : '',
    });
  }
  if (hasTorque) {
    specsGridItems.push({
      label: '最大トルク',
      value: `${formatNumber(specs.max_torque_nm, Number.isInteger(specs.max_torque_nm) ? 0 : 1)}`,
      unit: 'N・m',
      sub: specs.max_torque_rpm ? `/ ${formatNumber(specs.max_torque_rpm)} rpm` : '',
    });
  }
  if (hasWeight) {
    specsGridItems.push({
      label: '車両重量',
      value: `${formatNumber(specs.weight_kg, Number.isInteger(specs.weight_kg) ? 0 : 1)}`,
      unit: 'kg',
      sub: '',
    });
  }

  const signatureFeatures = specs.signature_tags || [];
  const standardFeatures = specs.feature_tags || [];
  const headerDispText = dispCc != null ? `${formatNumber(dispCc)} cc` : '';
  const headerEngineText = specs.engine_type || '';
  const headerLine1Html =
    headerDispText && headerEngineText
      ? `<span class="showcase-specs-disp-inline">${escapeHtml(headerDispText)}</span><span class="showcase-specs-line1-dot" aria-hidden="true">·</span><span class="showcase-specs-engine-title">${escapeHtml(headerEngineText)}</span>`
      : headerDispText
        ? `<span class="showcase-specs-disp-inline">${escapeHtml(headerDispText)}</span>`
        : headerEngineText
          ? `<span class="showcase-specs-engine-title">${escapeHtml(headerEngineText)}</span>`
          : `<span class="showcase-specs-engine-title">SPECIFICATION</span>`;
  const headerSubLine = [specs.transmission, specs.drive_type].filter(Boolean).join(' · ') || specs.drivetrain || '';
  const signatureIconSvg = `<svg class="showcase-sig-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8.8 1.5L3.2 9h4.2l-.6 5.5L12.8 7H8.6l.2-5.5z" fill="currentColor"/></svg>`;

  const specsCardHtml = showSpecsCard
    ? `
      <section class="card showcase-card showcase-specs-card is-showroom">
        <div class="showcase-specs-header-band">
          <div class="showcase-specs-header-left">
            <div class="showcase-specs-header-line1">
              ${headerLine1Html}
            </div>
            ${headerSubLine ? `<div class="showcase-specs-header-line2">${escapeHtml(headerSubLine)}</div>` : ''}
          </div>
          ${
            pwrVal != null
              ? `<span class="showcase-pwr-plate">PWR <strong>${formatNumber(pwrVal, 2)}</strong> <small>kg/PS</small></span>`
              : ''
          }
        </div>
        <div class="showcase-specs-body">
          ${
            signatureFeatures.length > 0
              ? `
            <div class="showcase-signature-strip">
              ${signatureFeatures
                .map(
                  (tag) => `
                    <span class="showcase-signature-plate">
                      ${signatureIconSvg}
                      <span class="showcase-signature-text">${escapeHtml(tag)}</span>
                    </span>
                  `
                )
                .join('')}
            </div>
          `
              : ''
          }
          ${
            specsGridItems.length > 0
              ? `
            <div class="showcase-specs-hairline-grid is-count-${specsGridItems.length}">
              ${specsGridItems
                .map(
                  (it) => `
                    <div class="showcase-spec-hairline-cell">
                      <span class="showcase-spec-label">${escapeHtml(it.label)}</span>
                      <div class="showcase-spec-val">${escapeHtml(it.value)} <small>${escapeHtml(it.unit)}</small></div>
                      ${it.sub ? `<span class="showcase-spec-sub">${escapeHtml(it.sub)}</span>` : ''}
                    </div>
                  `
                )
                .join('')}
            </div>
          `
              : ''
          }
          ${
            standardFeatures.length > 0
              ? `
            <div class="showcase-standard-features">
              ${standardFeatures
                .map((tag) => `<span class="showcase-standard-tag">${escapeHtml(tag)}</span>`)
                .join('')}
            </div>
          `
              : ''
          }
        </div>
      </section>
    `
    : '';

  // ② ヒストリーカード（所有車両: 相棒ヒストリー / レンタル: ヒストリー）
  const historyCardHtml = showHistoryCard
    ? `
      <section class="card showcase-card showcase-history-card">
        <div class="showcase-card-head">
          <h4 class="showcase-card-title">${isRental ? 'ヒストリー' : '相棒ヒストリー'}</h4>
          ${partnerBadgeHtml}
        </div>
        <div class="showcase-history-grid">
          <div class="showcase-history-cell">
            <span class="showcase-history-label">総走行距離</span>
            <strong>${formatNumber(historyDistance, 0)} <small>km</small></strong>
          </div>
          <div class="showcase-history-cell">
            <span class="showcase-history-label">旅の回数</span>
            <strong>${bikeTrips.length} <small>回</small></strong>
          </div>
          <div class="showcase-history-cell">
            <span class="showcase-history-label">ベスト燃費</span>
            <strong>${bestFuelVal != null ? `${formatNumber(bestFuelVal, 1)} <small>km/L</small>` : '—'}</strong>
          </div>
          <div class="showcase-history-cell">
            <span class="showcase-history-label">思い出写真</span>
            <strong>${candidatePhotos.length} <small>枚</small></strong>
          </div>
        </div>
      </section>
    `
    : '';

  // ③ カスタム・装着パーツリスト（カテゴリ別・5件超え折りたたみ）
  const partsCardHtml = (() => {
    if (!showPartsCard) return '';
    const isExpanded = state.showcasePartsExpandedIds.has(bike.id);
    const totalCount = profile.custom_parts.length;
    const displayLimit = isExpanded || totalCount <= 5 ? totalCount : 4;
    const orderedParts = [];
    for (const cat of SHOWCASE_PART_CATEGORIES) {
      for (const part of profile.custom_parts) {
        if (part.category === cat.id) orderedParts.push(part);
      }
    }
    const visibleParts = orderedParts.slice(0, displayLimit);
    return `
      <section class="card showcase-card showcase-parts-card">
        <div class="showcase-card-head">
          <h4 class="showcase-card-title">${isWishlistBike ? 'したいカスタム' : 'カスタム・装着パーツ'}</h4>
          <span class="field-hint">${totalCount}件</span>
        </div>
        <div class="showcase-parts-list">
          ${visibleParts
            .map((p) => {
              const catLabel = SHOWCASE_PART_CATEGORY_MAP[p.category]?.label || 'その他';
              return `
                <div class="showcase-part-row">
                  <div class="showcase-part-top">
                    <span class="showcase-part-cat-badge">${escapeHtml(catLabel)}</span>
                    <strong class="showcase-part-name">${escapeHtml(p.name)}</strong>
                    ${p.installed_date ? `<span class="showcase-part-date">${escapeHtml(p.installed_date.replace(/-/g, '/'))}</span>` : ''}
                  </div>
                  ${p.memo ? `<p class="showcase-part-memo">${escapeHtml(p.memo)}</p>` : ''}
                </div>
              `;
            })
            .join('')}
        </div>
        ${
          totalCount > 5
            ? `
          <button type="button" class="showcase-expand-btn" data-toggle-showcase-parts="${escapeHtml(bike.id)}">
            ${isExpanded ? '折りたたむ' : `すべて見る（全 ${totalCount} 件）`}
          </button>
        `
            : ''
        }
      </section>
    `;
  })();

  // ④ ベストショット展示棚（相棒ヒストリーと行った旅の記録の間に配置・0枚時は1行誘導カード）
  const bestShotsCardHtml =
    shelfPhotos.length > 0
      ? `
      <section class="card showcase-card showcase-shots-card is-shelf">
        <div class="showcase-card-head">
          <h4 class="showcase-card-title">ベストショット</h4>
          <button type="button" class="showcase-gallery-more-link" data-open-showcase-gallery="${escapeHtml(bike.id)}" data-gallery-filter="pinned">
            すべて見る →
          </button>
        </div>
        <div class="showcase-shelf-grid is-count-${shelfPhotos.length}">
          ${shelfPhotos
            .map((ph, idx) => {
              const pos = getShowcasePhotoPosition(profile, ph);
              const imgStyle = buildShowcasePhotoImgStyle(pos);
              return `
                <button type="button" class="showcase-shelf-tile ${shelfPhotos.length === 3 && idx === 0 ? 'is-lead' : ''}" data-open-showcase-photo="${idx}" data-longpress-preview="${escapeHtml(ph.url)}" data-caption="${escapeHtml(ph.caption || bike.name)}" aria-label="${escapeHtml(ph.caption || 'ベストショット')}を拡大">
                  <img src="${escapeHtml(ph.url)}" alt="${escapeHtml(ph.caption || bike.name)}" style="${imgStyle}" loading="lazy" />
                </button>
              `;
            })
            .join('')}
        </div>
      </section>
    `
      : `
      <button type="button" class="card showcase-shots-empty-strip" data-open-showcase-gallery="${escapeHtml(bike.id)}" data-gallery-filter="all">
        <span class="showcase-shots-empty-left">
          <span class="showcase-shots-empty-title">＋ ベストショットを選ぶ</span>
          <span class="showcase-shots-empty-sub">${candidatePhotos.length > 0 ? `写真 ${candidatePhotos.length} 枚から展示棚に飾る` : '端末から写真を追加して展示棚を作る'}</span>
        </span>
        <span class="showcase-shots-empty-arrow" aria-hidden="true">→</span>
      </button>
    `;

  // ④-2 行った旅の記録（横スクロールカード・タップで旅詳細へ直接遷移）
  const tripsTrailCardHtml = showTripsCard
    ? `
      <section class="card showcase-card showcase-trips-card">
        <div class="showcase-card-head">
          <h4 class="showcase-card-title">行った旅の記録</h4>
          <span class="field-hint">${bikeTrips.length}件</span>
        </div>
        <div class="showcase-trips-strip">
          ${bikeTrips
            .map((tr) => {
              const trStats = calculateTripStats(tr, bike, state.fuelLogs, state.maintenanceLogs, {
                exchangeRates: state.settings.exchangeRates,
              });
              const trCoverPath =
                trStats.coverMeta?.photo_path ||
                (trStats.spots.length > 0 ? getSpotPhotoPaths(trStats.spots[0])[0] || '' : '');
              const trCoverUrl = trCoverPath
                ? getResolvedThumbUrl(trCoverPath) || getKeyCachedPhotoUrl(trCoverPath)
                : '';
              const trDate = trStats.startDate ? trStats.startDate.replace(/-/g, '/') : '';
              return `
                <button type="button" class="showcase-trip-card" data-jump-trip-from-showcase="${escapeHtml(tr.id)}">
                  <div class="showcase-trip-thumb ${trCoverUrl ? '' : 'is-empty'}">
                    ${
                      trCoverUrl
                        ? `<img src="${escapeHtml(trCoverUrl)}" alt="${escapeHtml(tr.title)}" loading="lazy" />`
                        : `<span>🗺️</span>`
                    }
                  </div>
                  <div class="showcase-trip-meta">
                    <strong class="showcase-trip-title">${escapeHtml(tr.title)}</strong>
                    <div class="showcase-trip-sub">
                      ${trDate ? `<span>${escapeHtml(trDate)}</span>` : ''}
                      ${trStats.tripDistance != null ? `<span>${formatNumber(trStats.tripDistance, 1)} km</span>` : ''}
                    </div>
                  </div>
                </button>
              `;
            })
            .join('')}
        </div>
      </section>
    `
    : '';

  // ⑤ こだわりメモ
  const notesCardHtml = showNotesCard
    ? `
      <section class="card showcase-card showcase-notes-card">
        <div class="showcase-card-head">
          <h4 class="showcase-card-title">こだわりメモ</h4>
        </div>
        <p class="showcase-notes-body">${escapeHtml(profile.notes)}</p>
      </section>
    `
    : '';

  const emptyGuideCardHtml = !hasProfileEntry
    ? `
      <section class="card showcase-empty-cta">
        <div class="showcase-empty-cta-text">
          <strong>スペックやカスタムを登録する</strong>
          <p>出力・トルク・車両重量（パワーウェイトレシオ自動計算）や装着パーツ、お気に入り写真をまとめられます。</p>
        </div>
        <button type="button" class="btn btn-outline btn-sm" data-open-showcase-edit="${escapeHtml(bike.id)}">＋ 登録する</button>
      </section>
    `
    : '';

  return `
    <div class="showcase-root">
      <div class="showcase-toolbar">
        <span class="showcase-toolbar-title">ショーケース</span>
        <button type="button" class="care-inline-edit" data-open-showcase-edit="${escapeHtml(bike.id)}">編集</button>
      </div>
      ${emptyGuideCardHtml}
      ${specsCardHtml}
      ${historyCardHtml}
      ${bestShotsCardHtml}
      ${tripsTrailCardHtml}
      ${partsCardHtml}
      ${notesCardHtml}
    </div>
  `;
}

/**
 * 全画面「陳列室（ベストショット・ギャラリー）」ビュー
 * - 「ベストショット」「すべての写真」の2タブ構成（旅写真は自動で「すべての写真」へ統合）
 * - iPhone 写真アプリ風の3列正方形タイトグリッド・同日程グルーピング・背景透過ミニ情報
 * - ヘッダー「選択」による両タブ共通の一括選択＆旅写真保護付き削除
 */
function buildShowcaseGalleryPageHtml(bike) {
  const {
    allPhotosSorted,
    starredSet,
    pinnedSet,
    orderedBestShots,
  } = resolveShowcaseGalleryData(bike);

  const activeFilter = state.showcaseGalleryFilter === 'all' ? 'all' : 'pinned';
  const visiblePhotos = activeFilter === 'pinned' ? orderedBestShots : allPhotosSorted;
  const isSelectMode = Boolean(state.showcaseGallerySelectMode);

  const visibleIdSet = new Set(visiblePhotos.map((p) => p.id));
  const selectedIds = [...state.showcaseGallerySelectedIds].filter((id) => visibleIdSet.has(id));
  const selectedSet = new Set(selectedIds);
  const selectedCount = selectedIds.length;
  const allSelectedAreStarred =
    selectedCount > 0 && selectedIds.every((id) => starredSet.has(id));

  const gridContentHtml =
    visiblePhotos.length === 0
      ? `
      <div class="empty-state showcase-gallery-empty">
        <div class="empty-state-icon">🖼️</div>
        <h3>${
          activeFilter === 'pinned'
            ? 'まだベストショットが選ばれていません'
            : 'まだ写真がありません'
        }</h3>
        <p>${
          activeFilter === 'pinned' && allPhotosSorted.length > 0
            ? '「すべての写真」から写真を拡大して ☆ をタップすると、ここに集まります。'
            : '右下の「＋ 写真」から愛車の写真を追加できます。'
        }</p>
        ${
          activeFilter === 'pinned' && allPhotosSorted.length > 0
            ? `<button type="button" class="btn btn-outline btn-sm" data-showcase-gallery-filter="all">すべての写真 (${allPhotosSorted.length}) を開く</button>`
            : activeFilter === 'pinned'
              ? `<button type="button" class="btn btn-outline btn-sm" data-showcase-gallery-filter="all">すべての写真へ</button>`
              : ''
        }
      </div>
    `
      : `
      <div class="showcase-gallery-grid ${isSelectMode ? 'is-select-mode' : ''}" role="list" aria-label="Photo Log の写真一覧">
        ${visiblePhotos
          .map((ph, idx) => {
            const isFixedPin = pinnedSet.has(ph.id);
            const isSelected = selectedSet.has(ph.id);
            const dateStr = ph.date ? ph.date.replace(/-/g, '/') : '';
            const isTrip = ph.source === 'trip';
            const showTripTitle = isTrip && Boolean(ph.tripTitle);
            const hasOverlay = showTripTitle || Boolean(dateStr);
            const captionForPreview = isTrip
              ? [ph.tripTitle, dateStr].filter(Boolean).join(' · ')
              : dateStr || ph.caption || bike.name;

            return `
              <button
                type="button"
                class="showcase-gallery-tile ${isSelected ? 'is-selected' : ''}"
                data-gallery-tile-index="${idx}"
                data-gallery-photo-id="${escapeHtml(ph.id)}"
                data-longpress-preview="${escapeHtml(ph.url)}"
                data-caption="${escapeHtml(captionForPreview)}"
                aria-label="${escapeHtml(captionForPreview || '写真')}${isSelectMode ? (isSelected ? '（選択中）' : '（未選択）') : 'を拡大'}"
                ${isSelectMode ? `aria-pressed="${isSelected ? 'true' : 'false'}"` : ''}
              >
                <img src="${escapeHtml(ph.thumbUrl || ph.url)}" alt="${escapeHtml(captionForPreview || bike.name)}" loading="lazy" />
                ${
                  activeFilter === 'pinned' && isFixedPin && !isSelectMode
                    ? `<span class="showcase-gallery-fixed-pin" aria-label="先頭に固定中">
                        <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
                          <path d="M15.2 3.8l5 5-1.5 1.5-1.1-.4-3.7 3.7.7 3.1-1.4 1.4-3.2-3.2-4.6 4.6-1.1-1.1 4.6-4.6-3.2-3.2 1.4-1.4 3.1.7 3.7-3.7-.4-1.1 1.7-1.3z" fill="currentColor" />
                        </svg>
                      </span>`
                    : ''
                }
                ${
                  isSelectMode
                    ? `<span class="showcase-gallery-select-check ${isSelected ? 'is-checked' : ''}" aria-hidden="true">${isSelected ? '✓' : ''}</span>`
                    : ''
                }
                ${
                  hasOverlay
                    ? `<span class="showcase-gallery-tile-overlay">
                        ${showTripTitle ? `<span class="showcase-gallery-tile-trip">${escapeHtml(ph.tripTitle)}</span>` : ''}
                        ${dateStr ? `<span class="showcase-gallery-tile-date">${escapeHtml(dateStr)}</span>` : ''}
                      </span>`
                    : ''
                }
              </button>
            `;
          })
          .join('')}
      </div>
    `;

  const bulkActionBarHtml = isSelectMode
    ? `
      <div class="showcase-gallery-bulk-bar" role="region" aria-label="一括操作">
        <span class="showcase-gallery-bulk-count">${selectedCount}枚選択</span>
        <div class="showcase-gallery-bulk-actions">
          <button type="button" class="showcase-gallery-bulk-btn" data-gallery-bulk-action="date" ${selectedCount === 0 ? 'disabled' : ''}>
            <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
              <rect x="3.5" y="5" width="17" height="15.5" rx="2" stroke="currentColor" stroke-width="1.8" fill="none" />
              <path d="M8 3.5v3M16 3.5v3M3.5 9.5h17" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
            </svg>
            <span>日付変更</span>
          </button>
          ${
            activeFilter === 'pinned'
              ? `<button type="button" class="showcase-gallery-bulk-btn" data-gallery-bulk-action="unstar" ${selectedCount === 0 ? 'disabled' : ''}>★ 解除</button>`
              : allSelectedAreStarred
                ? `<button type="button" class="showcase-gallery-bulk-btn" data-gallery-bulk-action="unstar" ${selectedCount === 0 ? 'disabled' : ''}>★ 解除</button>`
                : `<button type="button" class="showcase-gallery-bulk-btn is-primary" data-gallery-bulk-action="star" ${selectedCount === 0 ? 'disabled' : ''}>★ 追加</button>`
          }
          <button type="button" class="showcase-gallery-bulk-btn is-danger" data-gallery-bulk-action="delete" ${selectedCount === 0 ? 'disabled' : ''}>削除</button>
        </div>
      </div>
    `
    : '';

  return `
    <div class="showcase-gallery-page ${isSelectMode ? 'has-bulk-bar' : ''} ${activeFilter === 'all' && !isSelectMode ? 'has-add-fab' : ''}">
      <div class="fuel-all-header">
        <div class="fuel-all-header-left">
          <button type="button" class="fuel-back-btn" data-action="close-showcase-gallery">← 愛車へ</button>
          <div class="fuel-all-title-wrap">
            <h3 class="fuel-all-title">Photo Log</h3>
            <div class="fuel-all-sub">${escapeHtml(bike.name)}</div>
          </div>
        </div>
        <div class="trip-detail-header-actions">
          ${
            visiblePhotos.length > 0 || isSelectMode
              ? `<button type="button" class="showcase-gallery-select-btn ${isSelectMode ? 'is-active' : ''}" data-action="toggle-gallery-select-mode">${isSelectMode ? 'キャンセル' : '選択'}</button>`
              : ''
          }
          <input type="file" id="showcase-gallery-upload-input" accept="image/*" multiple hidden />
        </div>
      </div>

      <div class="trip-cost-subseg showcase-gallery-tabs" role="tablist" aria-label="Photo Log の表示切り替え">
        <button type="button" class="trip-cost-subseg-btn ${activeFilter === 'pinned' ? 'is-active' : ''}" data-showcase-gallery-filter="pinned" role="tab" aria-selected="${activeFilter === 'pinned'}">
          ベストショット (${orderedBestShots.length})
        </button>
        <button type="button" class="trip-cost-subseg-btn ${activeFilter === 'all' ? 'is-active' : ''}" data-showcase-gallery-filter="all" role="tab" aria-selected="${activeFilter === 'all'}">
          すべての写真 (${allPhotosSorted.length})
        </button>
      </div>

      ${gridContentHtml}
      ${bulkActionBarHtml}
    </div>
  `;
}

/**
 * レンタル車両の利用期間に一致・重複する旅ログを検索する
 */
function findMatchingTripForRental(bike, rentalInfo = null) {
  if (!bike) return null;
  const r = rentalInfo && typeof rentalInfo === 'object' ? rentalInfo : bike.rental_info || {};
  const rStart = String(r.start_date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(rStart)) return null;
  const rEndRaw = String(r.end_date || '').trim();
  const rEnd = /^\d{4}-\d{2}-\d{2}$/.test(rEndRaw) && rEndRaw >= rStart ? rEndRaw : rStart;

  const bikeTrips = state.tripLogs
    .filter((t) => t.bike_id === bike.id)
    .sort(
      (a, b) =>
        new Date(b.updated_at || b.created_at || 0).getTime() -
        new Date(a.updated_at || a.created_at || 0).getTime()
    );

  // 開始日が完全一致するものを最優先
  const exact = bikeTrips.find((t) => String(t.start_date || '') === rStart);
  if (exact) return exact;

  // 次に期間が重複する旅ログを探索
  return (
    bikeTrips.find((t) => {
      const tStart = String(t.start_date || '');
      const tEnd = String(t.end_date || tStart);
      if (!tStart) return false;
      return tStart <= rEnd && tEnd >= rStart;
    }) || null
  );
}

/**
 * レンタル返却ODO・給油ODO・旅ログ帰宅ODOの双方向自動同期
 * - 現在の車両ODOより大きい数値であれば車両側（レンタル返却ODO／連携旅ログ帰宅ODO）へ自動同期
 */
async function syncLatestOdometerAcrossRecords({
  bikeId,
  newOdo,
  recordedDate = '',
  source = 'fuel', // 'fuel' | 'trip' | 'rental'
}) {
  const syncedParts = [];
  const odoVal = Number(newOdo);
  const bike = state.bikes.find((b) => b.id === bikeId);
  if (!bike || !Number.isFinite(odoVal) || odoVal <= 0) {
    return { syncedParts };
  }
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(String(recordedDate || '').trim())
    ? String(recordedDate).trim()
    : '';

  // 1. レンタル車両の返却ODO・返却日へ自動同期（給油・旅ログ保存時）
  if (source !== 'rental' && bike.ownership_type === 'rental') {
    const cur = bike.rental_info && typeof bike.rental_info === 'object' ? { ...bike.rental_info } : {};
    const curStart =
      cur.start_odo !== '' && cur.start_odo != null && Number.isFinite(Number(cur.start_odo))
        ? Number(cur.start_odo)
        : null;
    const curReturn =
      cur.return_odo !== '' && cur.return_odo != null && Number.isFinite(Number(cur.return_odo))
        ? Number(cur.return_odo)
        : null;
    const currentMax = Math.max(curStart ?? -1, curReturn ?? -1);

    if (odoVal > currentMax) {
      cur.return_odo = odoVal;
      if (cleanDate && (!cur.start_date || cleanDate >= cur.start_date) && (!cur.end_date || cleanDate > cur.end_date)) {
        cur.end_date = cleanDate;
      }
      if (Array.isArray(cur.sessions) && cur.sessions.length > 0) {
        const nextSessions = cur.sessions.map((s) => ({ ...s }));
        nextSessions[0].return_odo = odoVal;
        if (
          cleanDate &&
          (!nextSessions[0].start_date || cleanDate >= nextSessions[0].start_date) &&
          (!nextSessions[0].end_date || cleanDate > nextSessions[0].end_date)
        ) {
          nextSessions[0].end_date = cleanDate;
        }
        cur.sessions = nextSessions;
      }
      try {
        await applyBikeCarePatch(bike.id, { rental_info: cur });
        syncedParts.push('レンタル返却ODO');
      } catch (err) {
        console.warn('[MotoLog] sync rental return_odo failed:', err);
      }
    }
  }

  // 2. 給油記録保存時：同期間または進行中の旅ログの帰宅ODOを自動更新
  if (source === 'fuel' && !state.tripTableMissing) {
    const bikeTrips = state.tripLogs
      .filter((t) => t.bike_id === bike.id)
      .sort((a, b) => String(b.start_date || '').localeCompare(String(a.start_date || '')));

    const targetTrip = bikeTrips.find((t) => {
      const tStart = String(t.start_date || '');
      const tEnd = String(t.end_date || tStart);
      if (!tStart) return false;
      if (cleanDate && cleanDate >= tStart && cleanDate <= tEnd) return true;
      // 旅しながらの入力中（帰宅ODO未設定かつ開始日以降）
      if (t.end_odo == null && cleanDate && cleanDate >= tStart) return true;
      return false;
    });

    if (targetTrip) {
      const tStartOdo = targetTrip.start_odo != null ? Number(targetTrip.start_odo) : null;
      const tEndOdo = targetTrip.end_odo != null ? Number(targetTrip.end_odo) : null;
      const canUpdateEnd =
        (tStartOdo == null || odoVal >= tStartOdo) && (tEndOdo == null || odoVal > tEndOdo);
      if (canUpdateEnd) {
        const patch = { end_odo: odoVal };
        if (cleanDate && (!targetTrip.end_date || cleanDate > targetTrip.end_date)) {
          patch.end_date = cleanDate;
        }
        try {
          const updatedTrip = await repo.patchTripSync(targetTrip.id, patch);
          if (updatedTrip) {
            upsertById(state.tripLogs, updatedTrip);
            syncedParts.push('旅ログ帰宅ODO');
          }
        } catch (err) {
          console.warn('[MotoLog] sync trip end_odo failed:', err);
        }
      }
    }
  }

  return { syncedParts };
}

function buildRentalSessionFormHtml(session, bike, { isNew = false, canDelete = false } = {}) {
  const curr = CURRENCIES[bike.currency] || CURRENCIES.JPY;
  const s = session || {};
  const distanceMode = s.distance_mode === 'manual' ? 'manual' : 'odo';
  const sessionIdAttr = isNew ? '__new__' : String(s.id || '');
  const titleText = isNew ? '🔑 新しいレンタル情報を追加' : '🔑 レンタル・代車情報を編集';
  const submitLabel = isNew ? 'レンタルを追加' : 'レンタル情報を保存';

  return `
    <div class="care-card-header" style="margin-bottom:10px;">
      <div>
        <h3 class="care-card-title">${titleText}</h3>
        <p class="settings-desc" style="margin-top:2px;">利用開始日だけで保存できます。</p>
      </div>
    </div>

    <form id="rental-info-form" data-rental-session-id="${escapeHtml(sessionIdAttr)}" class="form-stack">
      <div class="field-row">
        <div class="field">
          <label for="rtab-start-date">利用開始日 <span class="req">*</span></label>
          <input id="rtab-start-date" name="start_date" type="date" required value="${escapeHtml(s.start_date || '')}" />
        </div>
        <div class="field">
          <label for="rtab-end-date">返却日</label>
          <input id="rtab-end-date" name="end_date" type="date" value="${escapeHtml(s.end_date || '')}" />
        </div>
      </div>

      <div class="form-section-box">
        <div class="form-section-title">🛣️ 走行距離</div>

        <div class="segment-group" role="radiogroup" aria-label="走行距離の入力方式" style="margin-bottom:10px;">
          <label class="segment-option">
            <input type="radio" name="rental_distance_mode" value="odo" ${distanceMode === 'odo' ? 'checked' : ''} />
            <span>ODOで入力</span>
          </label>
          <label class="segment-option">
            <input type="radio" name="rental_distance_mode" value="manual" ${distanceMode === 'manual' ? 'checked' : ''} />
            <span>走行距離で入力</span>
          </label>
        </div>

        <div id="rental-distance-odo-panel" class="field-row" ${distanceMode === 'odo' ? '' : 'hidden'}>
          <div class="field">
            <label for="rtab-start-odo">レンタル ODO (km)</label>
            <input id="rtab-start-odo" name="start_odo" type="number" inputmode="decimal" min="0" step="0.1"
              placeholder="例: 6200"
              value="${s.start_odo ?? ''}" />
          </div>
          <div class="field">
            <label for="rtab-return-odo">返却 ODO (km)</label>
            <input id="rtab-return-odo" name="return_odo" type="number" inputmode="decimal" min="0" step="0.1"
              placeholder="例: 6450"
              value="${s.return_odo ?? ''}" />
          </div>
        </div>

        <div id="rental-distance-manual-panel" class="form-stack" ${distanceMode === 'manual' ? '' : 'hidden'}>
          <div class="field">
            <label for="rtab-manual-distance">走行距離 (km)</label>
            <input id="rtab-manual-distance" name="manual_distance" type="number" inputmode="decimal" min="0" step="0.1"
              placeholder="例: 230.5"
              value="${s.manual_distance ?? ''}" />
          </div>
        </div>
      </div>

      <div class="field">
        <label for="rtab-shop">レンタル会社・店舗名</label>
        <input id="rtab-shop" name="shop_name" type="text" maxlength="60"
          placeholder="例: レンタル819 お台場店 / トヨタレンタカー"
          value="${escapeHtml(s.shop_name || '')}" />
      </div>

      <div class="field">
        <label for="rtab-base-fee">レンタル基本料金 (${curr.symbol})</label>
        <div class="input-prefix-wrap">
          <span class="input-prefix">${curr.symbol}</span>
          <input id="rtab-base-fee" name="base_fee" type="number" inputmode="decimal" min="0" step="${curr.decimals > 0 ? '0.01' : '1'}"
            placeholder="例: ${curr.sampleRental}"
            value="${(Number(s.base_fee) || 0) > 0 ? s.base_fee : ''}" />
        </div>
      </div>

      <div class="field">
        <label for="rtab-memo">思い出・乗り味メモ</label>
        <textarea id="rtab-memo" name="memo" rows="3" maxlength="300"
          placeholder="走ったルート、乗りやすさ、次回借りたい装備など">${escapeHtml(s.memo || '')}</textarea>
      </div>

      <div class="form-actions">
        ${
          canDelete
            ? `<button type="button" class="btn btn-danger-outline btn-sm" data-delete-rental-session="${escapeHtml(sessionIdAttr)}">削除</button>`
            : ''
        }
        <button type="button" class="btn btn-secondary" id="cancel-rental-info-edit-btn">キャンセル</button>
        <button type="submit" class="btn btn-primary btn-grow" id="rental-info-save-btn">${submitLabel}</button>
      </div>
    </form>
  `;
}

function buildRentalTabHtml(bike, stats) {
  const r = stats.rentalSummary;
  const sessions = Array.isArray(r.sessions) ? r.sessions : [];
  const totalTripCost = r.base_fee + stats.totalFuelCost;
  const isAddingNew = state.editingRentalSessionId === '__new__';

  const kpiDistanceSub =
    sessions.length > 1
      ? `全 ${sessions.length} 回の合計`
      : r.distance_mode === 'manual' && r.manual_distance != null
        ? '走行距離を直接入力'
        : r.start_odo != null && r.return_odo != null
          ? `${formatNumber(r.start_odo, 0)} → ${formatNumber(r.return_odo, 0)} km`
          : r.start_odo != null
            ? `出発 ${formatNumber(r.start_odo, 0)} km`
            : '貸出・返却ODOまたは走行距離から算出';

  const addButtonBarHtml = !isAddingNew
    ? `
      <div class="rental-sessions-toolbar">
        <span class="rental-sessions-toolbar-label">レンタル履歴${sessions.length > 0 ? `（${sessions.length}件・新しい順）` : ''}</span>
        <button type="button" class="btn btn-primary btn-sm" data-action="add-rental-session">＋ レンタルを追加</button>
      </div>
    `
    : '';

  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const newSessionFormCardHtml = isAddingNew
    ? `
      <section class="card rental-info-card is-editing">
        ${buildRentalSessionFormHtml(
          {
            start_date: todayStr,
            end_date: '',
            shop_name: r.shop_name || '',
            base_fee: null,
            start_odo: null,
            return_odo: null,
            distance_mode: 'odo',
            manual_distance: null,
            memo: '',
          },
          bike,
          { isNew: true, canDelete: false }
        )}
      </section>
    `
    : '';

  const sessionCardsHtml = sessions
    .map((s, idx) => {
      const isEditingThis = state.editingRentalSessionId === s.id;
      if (isEditingThis) {
        return `
          <section class="card rental-info-card is-editing">
            ${buildRentalSessionFormHtml(s, bike, { isNew: false, canDelete: true })}
          </section>
        `;
      }

      const distanceMode = s.distance_mode === 'manual' ? 'manual' : 'odo';
      const periodDisplay =
        s.start_date && s.end_date
          ? `${s.start_date.replace(/-/g, '/')} 〜 ${s.end_date.replace(/-/g, '/')}${s.days != null ? `（${s.days}日間）` : ''}`
          : s.start_date
            ? `${s.start_date.replace(/-/g, '/')} 〜`
            : s.end_date
              ? `〜 ${s.end_date.replace(/-/g, '/')}`
              : '';
      const sessionDist =
        sessions.length === 1 && s.distance === 0 && r.distance > 0 ? r.distance : s.distance;
      const distanceDetailDisplay =
        distanceMode === 'manual' && s.manual_distance != null
          ? `${formatNumber(s.manual_distance, 1)} km`
          : s.start_odo != null && s.return_odo != null
            ? `${formatNumber(s.start_odo, 1)} → ${formatNumber(s.return_odo, 1)} km（${formatNumber(sessionDist, 1)} km）`
            : s.start_odo != null
              ? `出発 ${formatNumber(s.start_odo, 1)} km`
              : s.return_odo != null
                ? `返却 ${formatNumber(s.return_odo, 1)} km`
                : '';

      const ordinalNum = sessions.length - idx;
      const cardTitleHtml =
        sessions.length > 1
          ? `🔑 第${ordinalNum}回レンタル${idx === 0 ? ' <span class="rental-latest-pill">最新</span>' : ''}`
          : '🔑 レンタル・代車情報';

      let tripFooterHtml = '';
      if (!state.tripTableMissing) {
        const matchedTrip = findMatchingTripForRental(bike, s);
        if (matchedTrip) {
          tripFooterHtml = `
            <div class="rental-session-trip-row is-linked">
              <span class="rental-session-trip-text">✓ 旅ログ「${escapeHtml(matchedTrip.title)}」と連携中</span>
              <button type="button" class="btn btn-outline btn-xs" data-open-trip-from-rental="${escapeHtml(matchedTrip.id)}">旅ログを開く →</button>
            </div>
          `;
        } else if (s.start_date) {
          tripFooterHtml = `
            <div class="rental-session-trip-row">
              <span class="rental-session-trip-text">🗺️ この日程で旅ログを作成できます</span>
              <button type="button" class="btn btn-secondary btn-xs" data-action="create-trip-from-rental" data-rental-session-id="${escapeHtml(s.id)}">＋ 旅ログ作成</button>
            </div>
          `;
        }
      }

      return `
        <section class="card rental-info-card">
          <div class="care-card-header">
            <h3 class="care-card-title">${cardTitleHtml}</h3>
            <button type="button" class="btn btn-secondary btn-xs" data-edit-rental-session="${escapeHtml(s.id)}">編集</button>
          </div>
          <div class="rental-info-summary-grid">
            <div class="rental-info-summary-item">
              <span class="rental-info-summary-label">利用期間</span>
              <strong class="rental-info-summary-val">${escapeHtml(periodDisplay || '未設定')}</strong>
            </div>
            <div class="rental-info-summary-item">
              <span class="rental-info-summary-label">${distanceMode === 'manual' ? '走行距離' : 'ODO / 走行距離'}</span>
              <strong class="rental-info-summary-val">${escapeHtml(distanceDetailDisplay || '未設定')}</strong>
            </div>
            ${
              s.shop_name
                ? `
              <div class="rental-info-summary-item is-full">
                <span class="rental-info-summary-label">レンタル会社・店舗名</span>
                <strong class="rental-info-summary-val">${escapeHtml(s.shop_name)}</strong>
              </div>
            `
                : ''
            }
            ${
              (Number(s.base_fee) || 0) > 0
                ? `
              <div class="rental-info-summary-item">
                <span class="rental-info-summary-label">レンタル基本料金</span>
                <strong class="rental-info-summary-val">${formatCurrency(s.base_fee, bike.currency)}</strong>
              </div>
            `
                : ''
            }
            ${
              s.memo
                ? `
              <div class="rental-info-summary-memo">
                <span class="rental-info-summary-label">思い出・乗り味メモ</span>
                <p>${escapeHtml(s.memo)}</p>
              </div>
            `
                : ''
            }
          </div>
          ${tripFooterHtml}
        </section>
      `;
    })
    .join('');

  const emptyCardHtml =
    sessions.length === 0 && !isAddingNew
      ? `
      <section class="card rental-info-card">
        <p class="care-empty-desc" style="margin:0;">まだレンタル情報が登録されていません。上の「＋ レンタルを追加」から利用日・走行距離・店舗名などを記録できます。</p>
      </section>
    `
      : '';

  return `
    <div class="kpi-grid">
      <div class="kpi-card is-highlight">
        <div class="kpi-label">レンタル走行距離</div>
        <div class="kpi-value">${formatNumber(r.distance, 1)} <small>km</small></div>
        <div class="kpi-sub">${escapeHtml(kpiDistanceSub)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">レンタル総費用</div>
        <div class="kpi-value">${formatCurrency(totalTripCost, bike.currency)}</div>
        <div class="kpi-sub">基本 ${formatCurrency(r.base_fee, bike.currency)} ＋ 燃料 ${formatCurrency(stats.totalFuelCost, bike.currency)}</div>
      </div>
    </div>

    ${addButtonBarHtml}
    ${newSessionFormCardHtml}
    ${sessionCardsHtml}
    ${emptyCardHtml}
  `;
}

function getYearMonthKey(isoOrDate) {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return 'unknown';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function formatYearMonthLabel(ymKey) {
  if (!ymKey || ymKey === 'unknown') return '日付不明';
  const [y, m] = ymKey.split('-');
  return `${Number(y)}年${Number(m)}月`;
}

function groupFuelLogsByMonth(logsDesc = []) {
  const map = new Map();
  for (const log of logsDesc) {
    const key = getYearMonthKey(log.recorded_at);
    let group = map.get(key);
    if (!group) {
      group = {
        key,
        label: formatYearMonthLabel(key),
        logs: [],
        totalAmount: 0,
        totalLiters: 0,
        calcDistance: 0,
        calcLiters: 0,
      };
      map.set(key, group);
    }
    group.logs.push(log);
    group.totalAmount += Number(log.amount) || 0;
    group.totalLiters += Number(log.liters) || 0;
    if (log.calcStatus === 'calculated' && log.distance > 0 && log.effectiveLiters > 0) {
      group.calcDistance += log.distance;
      group.calcLiters += log.effectiveLiters;
    }
  }
  return Array.from(map.values()).map((g) => ({
    ...g,
    avgKmPerLiter: g.calcLiters > 0 ? g.calcDistance / g.calcLiters : null,
  }));
}

function buildFuelLogCardHtml(bike, log) {
  let statusTag = '';
  let mainMetricHtml = '';
  let subCostHtml = '';

  if (log.calcStatus === 'calculated') {
    statusTag = `<span class="log-tag is-full">満タン${log.includesPartialCount > 0 ? ` (+途中${log.includesPartialCount}回合算)` : ''}</span>`;
    mainMetricHtml = `<div class="fuel-metric-main">${formatNumber(log.kmPerLiter, 1)} <small>km/L</small></div>`;
    subCostHtml = `<span>${formatCurrency(log.costPerKm, bike.currency, 2)} / km</span>`;
  } else if (log.calcStatus === 'baseline') {
    const isZero = Number(log.liters) === 0;
    statusTag = `<span class="log-tag is-baseline">${isZero ? '満タン基準点（0L）' : '初回満タン（基準点）'}</span>`;
    mainMetricHtml = `<div class="fuel-metric-main" style="color:#1d4ed8;font-size:15px;">${isZero ? '満タン出発・基準点' : '基準オド設定'}</div>`;
    subCostHtml = `<span>次回満タンから算出</span>`;
  } else if (log.calcStatus === 'partial') {
    statusTag = `<span class="log-tag is-partial">途中給油</span>`;
    mainMetricHtml = `<div class="fuel-metric-main" style="color:#b45309;font-size:15px;">次回満タン合算</div>`;
    subCostHtml = `<span>部分給油</span>`;
  } else if (log.calcStatus === 'no_odo') {
    statusTag = `<span class="log-tag">給油のみ</span>`;
    mainMetricHtml = `<div class="fuel-metric-main" style="color:#64748b;font-size:15px;">給油代のみ</div>`;
    subCostHtml = `<span>ODO未入力</span>`;
  } else {
    statusTag = `<span class="log-tag">計算対象外</span>`;
    mainMetricHtml = `<div class="fuel-metric-main" style="color:#64748b;font-size:15px;">- km/L</div>`;
    subCostHtml = `<span>オド値を確認</span>`;
  }

  const hasOdo = log.odometer != null && Number.isFinite(Number(log.odometer));

  return `
    <article class="log-card">
      <div class="log-card-head">
        <div class="log-date-row">
          <span class="log-date">${escapeHtml(formatDate(log.recorded_at))}</span>
          ${statusTag}
          ${log.fuel_type ? `<span class="log-tag is-fuel-type">油種: ${escapeHtml(log.fuel_type)}</span>` : ''}
        </div>
        <button type="button" class="log-edit-btn" data-edit-fuel="${escapeHtml(log.id)}">編集</button>
      </div>

      <div class="fuel-metrics-row">
        <div>
          ${mainMetricHtml}
          <div style="font-size:11.5px;color:#64748b;">
            ${
              log.distance != null
                ? `走行 +${formatNumber(log.distance, 1)} km`
                : hasOdo
                  ? `ODO ${formatNumber(log.odometer, 1)} km`
                  : '燃費計算なし'
            }
          </div>
        </div>
        <div class="fuel-metric-cost">
          <strong>${formatCurrency(log.amount, bike.currency)}</strong>
          ${subCostHtml}
        </div>
      </div>

      <div class="log-meta-strip">
        ${hasOdo ? `<span>ODO: <strong>${formatNumber(log.odometer, 1)} km</strong></span>` : ''}
        <span>給油: <strong>${formatNumber(log.liters, 2)} L</strong></span>
        ${log.unitPricePerLiter != null ? `<span>単価: ${formatCurrency(log.unitPricePerLiter, bike.currency, 1)}/L</span>` : ''}
      </div>

      ${log.memo ? `<p class="log-memo">${escapeHtml(log.memo)}</p>` : ''}
    </article>
  `;
}

function buildFuelTabHtml(bike, stats) {
  const currentMonthKey = getYearMonthKey(new Date());
  const currentMonthLabel = formatYearMonthLabel(currentMonthKey);
  const monthGroups = groupFuelLogsByMonth(stats.fuelLogsDesc);
  const currentMonthLogs = stats.fuelLogsDesc.filter(
    (log) => getYearMonthKey(log.recorded_at) === currentMonthKey
  );
  const otherMonthCount = stats.fuelLogsDesc.length - currentMonthLogs.length;

  // 「全て見る →」展開時：月ごとに区切った全履歴ビュー
  if (state.fuelHistoryShowAll && stats.fuelLogsDesc.length > 0) {
    const groupsHtml = monthGroups
      .map((group, idx) => {
        const isCurrentMonth = group.key === currentMonthKey;
        const defaultOpen = idx < 2;
        return `
          <details class="month-group-card" ${defaultOpen ? 'open' : ''}>
            <summary class="month-group-summary">
              <div class="month-group-left">
                <span class="month-group-chevron">▸</span>
                <span class="month-group-label">${escapeHtml(group.label)}</span>
                ${isCurrentMonth ? '<span class="month-group-now-badge">今月</span>' : ''}
                <span class="month-group-count">${group.logs.length}件</span>
              </div>
              <div class="month-group-stats">
                <strong>${formatCurrency(group.totalAmount, bike.currency)}</strong>
                <span>${formatNumber(group.totalLiters, 1)} L${group.avgKmPerLiter != null ? ` ・ 平均 ${formatNumber(group.avgKmPerLiter, 1)} km/L` : ''}</span>
              </div>
            </summary>
            <div class="month-group-body">
              ${group.logs.map((log) => buildFuelLogCardHtml(bike, log)).join('')}
            </div>
          </details>
        `;
      })
      .join('');

    return `
      <div class="fuel-all-header">
        <div class="fuel-all-header-left">
          <button type="button" class="fuel-back-btn" data-action="close-all-fuel-logs">← 戻る</button>
          <div class="fuel-all-title-wrap">
            <h3 class="fuel-all-title">全ての給油履歴（月別）</h3>
            <div class="fuel-all-sub">全 ${stats.fuelLogsDesc.length} 件・${monthGroups.length} ヶ月分</div>
          </div>
        </div>
        <button type="button" class="section-action" data-action="add-fuel">＋ 追加</button>
      </div>

      <div class="month-group-list">${groupsHtml}</div>
    `;
  }

  let logsSectionHtml = '';
  if (stats.fuelLogsDesc.length === 0) {
    logsSectionHtml = `
      <div class="empty-state">
        <div class="empty-state-icon">⛽</div>
        <h3>給油記録がまだありません</h3>
        <p>満タン給油を2回以上記録すると、燃費（km/L）と1kmあたり燃料代・推移グラフが自動計算されます。</p>
        <button type="button" class="btn btn-primary" data-action="add-fuel">＋ 最初の給油を記録</button>
      </div>
    `;
  } else {
    const currentLogsHtml =
      currentMonthLogs.length > 0
        ? currentMonthLogs.map((log) => buildFuelLogCardHtml(bike, log)).join('')
        : `<div class="fuel-month-empty-card">${escapeHtml(currentMonthLabel)}の給油記録はまだありません</div>`;

    const seeAllMeta =
      otherMonthCount > 0
        ? `（他 ${otherMonthCount}件・全${monthGroups.length}ヶ月）`
        : `（月別一覧・全${stats.fuelLogsDesc.length}件）`;

    logsSectionHtml = `
      ${currentLogsHtml}
      <button type="button" class="fuel-see-all-btn" data-action="open-all-fuel-logs">
        <span>全て見る<span class="fuel-see-all-meta">${escapeHtml(seeAllMeta)}</span></span>
        <span class="fuel-see-all-arrow">→</span>
      </button>
    `;
  }

  return `
    <div class="kpi-grid">
      <div class="kpi-card is-highlight">
        <div class="kpi-label">平均燃費</div>
        <div class="kpi-value">${stats.avgKmPerLiter != null ? `${formatNumber(stats.avgKmPerLiter, 1)} <small>km/L</small>` : '-'}</div>
        <div class="kpi-sub">${stats.latestKmPerLiter != null ? `直近 ${formatNumber(stats.latestKmPerLiter, 1)} km/L` : '満タン2回以上で算出'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">平均燃料コスト</div>
        <div class="kpi-value">${stats.avgCostPerKm != null ? `${formatCurrency(stats.avgCostPerKm, bike.currency, 2)}<small>/km</small>` : '-'}</div>
        <div class="kpi-sub">1kmあたりの燃料代</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">総走行距離</div>
        <div class="kpi-value">${formatNumber(stats.totalDistance, 1)} <small>km</small></div>
        <div class="kpi-sub">初期 ${formatNumber(bike.initial_odometer, 0)} km から</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">累計燃料代</div>
        <div class="kpi-value">${formatCurrency(stats.totalFuelCost, bike.currency)}</div>
        <div class="kpi-sub">計 ${formatNumber(stats.totalFuelLiters, 1)} L 給油</div>
      </div>
    </div>

    <section class="card chart-card" id="fuel-chart-container"></section>

    <div class="section-header">
      <h3 class="section-title">${stats.fuelLogsDesc.length > 0 ? `給油履歴（${escapeHtml(currentMonthLabel)}）` : '給油履歴'}</h3>
      <button type="button" class="section-action" data-action="add-fuel">＋ 給油追加</button>
    </div>

    <div class="log-list">${logsSectionHtml}</div>
  `;
}

function buildTireRowHtml(sideLabel, tire) {
  if (!tire.hasAny) {
    return `
      <div class="care-item-row is-muted">
        <div class="care-item-head">
          <span class="tire-side-pill">${escapeHtml(sideLabel)}</span>
          <span class="care-empty-inline">未登録</span>
        </div>
      </div>
    `;
  }

  const trk = tire.tracker;
  let badgeHtml = '';
  let barHtml = '';
  let subMeta = '';

  if (trk.hasLastOdo && trk.hasInterval) {
    const cls = trk.status === 'due' ? 'is-due' : trk.status === 'warn' ? 'is-warn' : '';
    const badgeText =
      trk.remaining <= 0
        ? `目安を ${formatNumber(Math.abs(trk.remaining), 0)} km 超過`
        : `残り ${formatNumber(trk.remaining, 0)} km`;
    badgeHtml = `<span class="oil-status-badge ${cls}">${badgeText}</span>`;
    barHtml = `
      <div class="progress-track">
        <div class="progress-fill ${cls}" style="width:${trk.progressPct}%"></div>
      </div>
    `;
    subMeta = `装着時 ${formatNumber(tire.installed_odo, 0)} km ・ 走行 ${formatNumber(trk.traveled, 0)} / ${formatNumber(tire.interval_km, 0)} km`;
  } else if (trk.hasLastOdo) {
    subMeta = `装着時 ODO: ${formatNumber(tire.installed_odo, 0)} km（装着後 ${formatNumber(trk.traveled, 0)} km 走行）`;
  } else if (tire.interval_km) {
    subMeta = `交換目安: ${formatNumber(tire.interval_km, 0)} km（装着距離未設定）`;
  }

  return `
    <div class="care-item-row">
      <div class="care-item-head">
        <div class="care-item-title-wrap">
          <span class="tire-side-pill">${escapeHtml(sideLabel)}</span>
          <strong class="care-item-name">${escapeHtml(tire.brand || '銘柄未設定')}</strong>
          ${tire.size ? `<span class="tire-size-pill">${escapeHtml(tire.size)}</span>` : ''}
        </div>
        ${badgeHtml}
      </div>
      ${subMeta ? `<div class="care-item-sub">${escapeHtml(subMeta)}</div>` : ''}
      ${barHtml}
    </div>
  `;
}

function groupMaintLogsByMonth(logsDesc = []) {
  const map = new Map();
  for (const log of logsDesc) {
    const key = getYearMonthKey(log.recorded_at);
    let group = map.get(key);
    if (!group) {
      group = {
        key,
        label: formatYearMonthLabel(key),
        logs: [],
        totalAmount: 0,
      };
      map.set(key, group);
    }
    group.logs.push(log);
    group.totalAmount += Number(log.amount) || 0;
  }
  return Array.from(map.values());
}

function getSyncedTrackerLabelsForLog(bike, log) {
  let raw = log?.synced_trackers;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = null;
    }
  }
  if (!raw || typeof raw !== 'object') return [];
  const labels = [];
  if (raw.engine_oil === true) {
    labels.push('エンジンオイル');
  }
  if (raw.car_tire) {
    labels.push('タイヤ4本');
  } else {
    if (raw.front_tire && raw.rear_tire) {
      labels.push('前後タイヤ');
    } else if (raw.front_tire) {
      labels.push('Fタイヤ');
    } else if (raw.rear_tire) {
      labels.push('Rタイヤ');
    }
  }
  const ids = Array.isArray(raw.tracker_ids) ? raw.tracker_ids.map(String) : [];
  if (ids.length > 0) {
    const trackers = Array.isArray(bike?.custom_trackers) ? bike.custom_trackers : [];
    const nameById = new Map(trackers.map((t) => [String(t.id), String(t.name || '').trim()]));
    for (const id of ids) {
      labels.push(nameById.get(id) || '消耗品トラッカー');
    }
  }
  return labels;
}

function buildMaintenanceLogCardHtml(bike, log) {
  const cat = getCategoryMeta(log.category);
  const photoPaths = Array.isArray(log.photo_paths) ? log.photo_paths : [];
  const syncedLabels = getSyncedTrackerLabelsForLog(bike, log);
  const syncedTagHtml =
    syncedLabels.length > 0
      ? `<span class="log-tag is-synced-tag" title="トラッカー自動連動済み">🔗 ${escapeHtml(syncedLabels.join('・'))}</span>`
      : '';
  const thumbsHtml =
    photoPaths.length > 0
      ? `
      <div class="photo-thumb-grid">
        ${photoPaths
          .map((p, idx) => {
            const url = getResolvedThumbUrl(p);
            return `
              <button type="button" class="photo-thumb-btn"
                data-open-lightbox="${escapeHtml(log.id)}" data-photo-index="${idx}"
                aria-label="写真${idx + 1}をフル画面で拡大表示">
                ${url ? `<img src="${escapeHtml(url)}" alt="整備写真 ${idx + 1}" loading="lazy" />` : ''}
                <span class="photo-thumb-zoom-hint">拡大</span>
              </button>
            `;
          })
          .join('')}
      </div>
    `
      : '';

  return `
    <article class="log-card">
      <div class="log-card-head">
        <div class="log-date-row">
          <span class="category-badge" style="color:${cat.color};background:${cat.bg};">${escapeHtml(cat.label)}</span>
          ${log.oil_filter_changed ? '<span class="log-tag is-full">エレメント同時交換</span>' : ''}
          ${syncedTagHtml}
          <span class="log-date">${escapeHtml(formatDate(log.recorded_at))}</span>
        </div>
        <div class="maint-head-right">
          <span class="maint-amount">${formatCurrency(log.amount, bike.currency)}</span>
          <button type="button" class="log-edit-btn" data-edit-maint="${escapeHtml(log.id)}">編集</button>
        </div>
      </div>

      <div class="log-meta-strip">
        <span>施工時 ODO: <strong>${formatNumber(log.odometer, 1)} km</strong></span>
        ${photoPaths.length > 0 ? `<span>📷 写真 ${photoPaths.length}枚</span>` : ''}
      </div>

      ${log.details ? `<p class="log-memo">${escapeHtml(log.details)}</p>` : ''}
      ${thumbsHtml}
    </article>
  `;
}

function buildMaintenanceTabHtml(bike, stats) {
  const isCar = bike.vehicle_type === 'car';
  const currentMonthKey = getYearMonthKey(new Date());
  const currentMonthLabel = formatYearMonthLabel(currentMonthKey);

  // 「全て見る →」展開時：上部カテゴリ別タブ＋月別アコーディオンの全履歴ビュー
  if (state.maintHistoryShowAll && stats.maintLogsDesc.length > 0) {
    const activeCat = state.maintHistoryCategory || 'all';
    const catCountMap = new Map();
    for (const log of stats.maintLogsDesc) {
      const cid = log.category || 'other';
      catCountMap.set(cid, (catCountMap.get(cid) || 0) + 1);
    }

    const catTabsHtml = [
      { id: 'all', label: 'すべて', count: stats.maintLogsDesc.length },
      ...MAINTENANCE_CATEGORIES.map((c) => ({
        id: c.id,
        label: c.label,
        count: catCountMap.get(c.id) || 0,
      })),
    ]
      .map(
        (tab) => `
        <button type="button" class="maint-cat-tab ${activeCat === tab.id ? 'is-active' : ''}" data-maint-cat-tab="${escapeHtml(tab.id)}" role="tab" aria-selected="${activeCat === tab.id}">
          <span>${escapeHtml(tab.label)}</span>
          <span class="maint-cat-tab-count">${tab.count}</span>
        </button>
      `
      )
      .join('');

    const filteredLogs =
      activeCat === 'all'
        ? stats.maintLogsDesc
        : stats.maintLogsDesc.filter((l) => (l.category || 'other') === activeCat);
    const filteredGroups = groupMaintLogsByMonth(filteredLogs);
    const activeCatMeta = activeCat === 'all' ? null : getCategoryMeta(activeCat);

    const groupsBodyHtml =
      filteredGroups.length === 0
        ? `
        <div class="fuel-month-empty-card">
          「${escapeHtml(activeCatMeta?.label || '')}」のメンテナンス・修理記録はまだありません
        </div>
      `
        : `
        <div class="month-group-list">
          ${filteredGroups
            .map((group, idx) => {
              const isCurrentMonth = group.key === currentMonthKey;
              const defaultOpen = idx < 2;
              return `
                <details class="month-group-card" ${defaultOpen ? 'open' : ''}>
                  <summary class="month-group-summary">
                    <div class="month-group-left">
                      <span class="month-group-chevron">▸</span>
                      <span class="month-group-label">${escapeHtml(group.label)}</span>
                      ${isCurrentMonth ? '<span class="month-group-now-badge">今月</span>' : ''}
                      <span class="month-group-count">${group.logs.length}件</span>
                    </div>
                    <div class="month-group-stats">
                      <strong>${formatCurrency(group.totalAmount, bike.currency)}</strong>
                      <span>月間整備費</span>
                    </div>
                  </summary>
                  <div class="month-group-body">
                    ${group.logs.map((log) => buildMaintenanceLogCardHtml(bike, log)).join('')}
                  </div>
                </details>
              `;
            })
            .join('')}
        </div>
      `;

    return `
      <div class="fuel-all-header">
        <div class="fuel-all-header-left">
          <button type="button" class="fuel-back-btn" data-action="close-all-maint-logs">← 戻る</button>
          <div class="fuel-all-title-wrap">
            <h3 class="fuel-all-title">全てのメンテナンス履歴</h3>
            <div class="fuel-all-sub">全 ${stats.maintLogsDesc.length} 件${activeCat !== 'all' ? `・${escapeHtml(activeCatMeta?.label || '')} ${filteredLogs.length}件` : ''}</div>
          </div>
        </div>
        <button type="button" class="section-action" data-action="add-maint">＋ 追加</button>
      </div>

      <div class="maint-cat-tabs" role="tablist" aria-label="カテゴリ別絞り込み">
        ${catTabsHtml}
      </div>

      ${groupsBodyHtml}
    `;
  }
  const interval =
    Number(bike.oil_change_interval_km) ||
    (isCar ? 5000 : APP_CONFIG.OIL_CHANGE_INTERVAL_KM || 3000);
  let oilBadgeCls = '';
  let oilBadgeText = '未記録';
  let oilProgressPct = 0;

  if (stats.distanceSinceLastOil != null) {
    oilProgressPct = Math.min(100, Math.round((stats.distanceSinceLastOil / interval) * 100));
    if (stats.distanceSinceLastOil >= interval) {
      oilBadgeCls = 'is-due';
      oilBadgeText = '交換時期目安を超過';
    } else if (stats.distanceSinceLastOil >= interval * 0.8) {
      oilBadgeCls = 'is-warn';
      oilBadgeText = 'そろそろ交換目安';
    } else {
      oilBadgeCls = '';
      oilBadgeText = `目安まで残り ${formatNumber(Math.max(0, interval - stats.distanceSinceLastOil), 0)} km`;
    }
  }

  // タイヤ管理カード（バイク: 前後別 / 車: 4本共通 + 異径補足メモ + 指定空気圧）
  const hasAnyTire = isCar
    ? stats.tires.all.hasAny || Boolean(stats.tires.note)
    : stats.tires.front.hasAny || stats.tires.rear.hasAny;
  const fPsi = (bike.front_tire_pressure || '').trim();
  const rPsi = (bike.rear_tire_pressure || '').trim();
  const tirePressureStripHtml =
    fPsi || rPsi
      ? `
      <div class="spec-inline-strip">
        ${fPsi ? `<span class="spec-inline-chip">💨 F指定空気圧: ${escapeHtml(fPsi)}</span>` : ''}
        ${rPsi ? `<span class="spec-inline-chip">💨 R指定空気圧: ${escapeHtml(rPsi)}</span>` : ''}
      </div>
    `
      : '';

  const tiresBodyHtml = isCar
    ? hasAnyTire
      ? `
          <div class="care-item-list">
            ${buildTireRowHtml('4本共通', stats.tires.all)}
            ${stats.tires.note ? `<div class="tire-note-box">📝 ${escapeHtml(stats.tires.note)}</div>` : ''}
          </div>
        `
      : `<p class="care-empty-desc">4本共通のタイヤ銘柄・サイズ・装着距離・交換目安（および異径車向け補足メモ）を登録できます。</p>`
    : hasAnyTire
      ? `
          <div class="care-item-list">
            ${buildTireRowHtml('フロント', stats.tires.front)}
            ${buildTireRowHtml('リア', stats.tires.rear)}
          </div>
        `
      : `<p class="care-empty-desc">フロント・リア別のタイヤ銘柄やサイズ・装着距離・交換目安を登録すると、残り距離ゲージで管理できます。</p>`;

  const tiresCardHtml = `
    <section class="card care-card">
      <div class="care-card-header">
        <h3 class="care-card-title">${isCar ? '🛞 タイヤ管理（4本共通）' : '🛞 前後タイヤ管理'}</h3>
        <button type="button" class="care-mini-btn" data-action="edit-tires">${hasAnyTire ? '編集' : '＋ 登録'}</button>
      </div>
      ${tirePressureStripHtml}
      ${tiresBodyHtml}
    </section>
  `;

  // 自由追加消耗品トラッカーカード
  const customTrackersHtml =
    stats.customTrackers.length === 0
      ? `<p class="care-empty-desc">Vベルト・チェーン清掃・冷却水・プラグなど、車種に合わせて好きな消耗品トラッカーを追加できます。</p>`
      : `
      <div class="care-item-list">
        ${stats.customTrackers
          .map((item) => {
            const trk = item.tracker;
            const cls = trk.status === 'due' ? 'is-due' : trk.status === 'warn' ? 'is-warn' : '';
            const badgeText =
              trk.remaining <= 0
                ? `${formatNumber(Math.abs(trk.remaining), 0)} km 超過`
                : `残り ${formatNumber(trk.remaining, 0)} km`;
            return `
              <div class="care-item-row">
                <div class="care-item-head">
                  <strong class="care-item-name">${escapeHtml(item.name)}</strong>
                  <div class="care-item-right">
                    <span class="oil-status-badge ${cls}">${badgeText}</span>
                    <button type="button" class="care-inline-edit" data-edit-tracker="${escapeHtml(item.id)}">編集</button>
                  </div>
                </div>
                <div class="care-item-sub">
                  前回 ${formatNumber(item.last_odo, 0)} km ・ 走行 ${formatNumber(trk.traveled, 0)} / ${formatNumber(item.interval_km, 0)} km
                </div>
                <div class="progress-track">
                  <div class="progress-fill ${cls}" style="width:${trk.progressPct}%"></div>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;

  const customTrackersWarnCount = stats.customTrackers.filter(
    (t) => t.tracker.status === 'due' || t.tracker.status === 'warn'
  ).length;
  const isSameDetailsBike = state.openDetailsBikeId === bike.id;
  const isCustomTrackersOpen = isSameDetailsBike && state.customTrackersOpen;
  const isCareTipsOpen = isSameDetailsBike && state.careTipsOpen;
  const wiperSize = isCar ? (bike.wiper_size || '').trim() : '';
  const wiperStripHtml = wiperSize
    ? `
      <div class="spec-inline-strip">
        <span class="spec-inline-chip">🧹 ワイパーサイズ: ${escapeHtml(wiperSize)}</span>
      </div>
    `
    : '';

  const customTrackersCardHtml = `
    <details class="card care-details-card" id="custom-trackers-details" ${isCustomTrackersOpen ? 'open' : ''}>
      <summary class="care-details-summary">
        <div class="care-details-summary-left">
          <span class="care-details-chevron">▸</span>
          <h3 class="care-card-title">📋 消耗品トラッカー (${stats.customTrackers.length})</h3>
        </div>
        ${
          customTrackersWarnCount > 0
            ? `<span class="oil-status-badge is-warn">要確認 ${customTrackersWarnCount}件</span>`
            : `<span class="field-hint">タップで開く</span>`
        }
      </summary>
      <div class="care-details-content">
        <div class="care-card-header is-wrap">
          <span class="field-hint">${isCar ? '消耗品・ワイパーを任意登録' : '車種に合わせて自由に項目を追加'}</span>
          <div class="care-header-actions">
            ${
              isCar
                ? `<button type="button" class="care-mini-btn" data-action="edit-wiper-spec">${wiperSize ? 'ワイパー編集' : '＋ ワイパー登録'}</button>`
                : ''
            }
            <button type="button" class="care-mini-btn" data-action="add-tracker">＋ 項目追加</button>
          </div>
        </div>
        ${wiperStripHtml}
        ${customTrackersHtml}
      </div>
    </details>
  `;

  // 車両タイプ別「整備Tips・おすすめトラッカー」カード（デフォルト折りたたみ）
  const careRec = getBikeCareRecommendations(bike);
  const existingTrackerNames = new Set(stats.customTrackers.map((t) => t.name));
  const missingRecsUnique = [];
  const seenRecNames = new Set();
  for (const r of careRec.recommendedTrackers) {
    if (!existingTrackerNames.has(r.name) && !seenRecNames.has(r.name)) {
      seenRecNames.add(r.name);
      missingRecsUnique.push(r);
    }
  }

  const tipsCardHtml = careRec.hasSelection
    ? `
      <details class="card tips-card care-details-card" id="care-tips-details" ${isCareTipsOpen ? 'open' : ''}>
        <summary class="care-details-summary">
          <div class="care-details-summary-left">
            <span class="care-details-chevron">▸</span>
            <h3 class="care-card-title">💡 ${careRec.isCar ? '車向け' : '車種別'} 整備Tips・おすすめ消耗品</h3>
          </div>
          <span class="field-hint">${careRec.tips.length}件</span>
        </summary>
        <div class="care-details-content">
          <div class="care-card-header">
            <div class="tips-type-tags" style="margin-top:0;">
              ${careRec.isCar ? '<span class="log-tag is-baseline">🚗 車（自動車）</span>' : ''}
              ${!careRec.isCar && bike.cooling_type ? `<span class="log-tag is-baseline">${careRec.coolingMeta.icon || ''} ${escapeHtml(careRec.coolingMeta.label)}</span>` : ''}
              ${bike.bike_category ? `<span class="log-tag is-fuel-type">${careRec.categoryMeta.icon || ''} ${escapeHtml(careRec.categoryMeta.label)}</span>` : ''}
              ${bike.displacement_cc ? `<span class="log-tag">${formatNumber(bike.displacement_cc)} cc</span>` : ''}
            </div>
            <button type="button" class="care-mini-btn" data-edit-bike="${escapeHtml(bike.id)}">タイプ変更</button>
          </div>

          ${
            careRec.recommendedTrackers.length > 0
              ? `
            <div class="rec-trackers-box">
              <div class="rec-trackers-head">
                <span>おすすめ消耗品セット</span>
                ${
                  missingRecsUnique.length > 0
                    ? `<button type="button" class="rec-bulk-btn" data-action="add-all-rec-trackers">＋ 未登録(${missingRecsUnique.length}件)を一括追加</button>`
                    : `<span class="rec-all-done">✓ すべて登録済み</span>`
                }
              </div>
              <div class="rec-chip-list">
                ${careRec.recommendedTrackers
                  .map((rec) => {
                    const exists = existingTrackerNames.has(rec.name);
                    const chipText = rec.label || `${rec.name} (${formatNumber(rec.interval_km)}km)`;
                    return exists
                      ? `<span class="rec-chip is-added">✓ ${escapeHtml(chipText)}</span>`
                      : `<button type="button" class="rec-chip" data-add-rec-name="${escapeHtml(rec.name)}" data-add-rec-km="${rec.interval_km}">＋ ${escapeHtml(chipText)}</button>`;
                  })
                  .join('')}
              </div>
            </div>
          `
              : ''
          }

          <ul class="tips-list" style="margin-top:0;">
            ${careRec.tips
              .map(
                (tip) => `
              <li>
                <strong>${escapeHtml(tip.title)}</strong>
                <p>${escapeHtml(tip.detail)}</p>
              </li>
            `
              )
              .join('')}
          </ul>
        </div>
      </details>
    `
    : `
      <details class="card tips-card is-unconfigured care-details-card" id="care-tips-details" ${isCareTipsOpen ? 'open' : ''}>
        <summary class="care-details-summary">
          <div class="care-details-summary-left">
            <span class="care-details-chevron">▸</span>
            <h3 class="care-card-title">💡 車種別 整備Tips・おすすめ消耗品</h3>
          </div>
          <span class="field-hint">未設定</span>
        </summary>
        <div class="care-details-content">
          <p class="care-empty-desc">車両編集で「水冷 / 空冷」や車種タイプを設定すると、車種に合った整備Tipsとおすすめ消耗品セットが自動表示されます。</p>
          <div>
            <button type="button" class="care-mini-btn" data-edit-bike="${escapeHtml(bike.id)}">タイプを設定する</button>
          </div>
        </div>
      </details>
    `;

  // 保険・税金・点検の期限メモカード
  const deadlinesListHtml =
    stats.deadlines.length === 0
      ? `<p class="care-empty-desc">自賠責保険・任意保険・税金・車検・排ガス点検などの期限を登録すると「あと◯日」でカウントダウン表示されます。</p>`
      : `
      <div class="deadline-list">
        ${stats.deadlines
          .map((dl) => {
            const cd = dl.countdown;
            const badgeCls =
              cd.status === 'expired' ? 'is-due' : cd.status === 'soon' ? 'is-warn' : '';
            const periodText = dl.start_date
              ? `加入: ${dl.start_date.replace(/-/g, '/')} → 期限: ${dl.due_date.replace(/-/g, '/')}`
              : `期限: ${dl.due_date.replace(/-/g, '/')}`;
            return `
              <div class="deadline-row ${badgeCls}">
                <div class="deadline-top">
                  <div class="deadline-info">
                    <strong class="deadline-name">${escapeHtml(dl.name)}</strong>
                    <div class="deadline-meta-row">
                      <span class="deadline-date">${escapeHtml(periodText)}</span>
                      ${dl.company ? `<span class="deadline-company-tag">🏢 ${escapeHtml(dl.company)}</span>` : ''}
                    </div>
                  </div>
                  <div class="care-item-right">
                    <span class="oil-status-badge ${badgeCls}">${escapeHtml(cd.label)}</span>
                    <button type="button" class="care-inline-edit" data-edit-deadline="${escapeHtml(dl.id)}">編集</button>
                  </div>
                </div>
                ${dl.memo ? `<p class="deadline-memo">${escapeHtml(dl.memo)}</p>` : ''}
              </div>
            `;
          })
          .join('')}
      </div>
    `;

  const deadlinesCardHtml = `
    <section class="card care-card" id="deadlines-section">
      <div class="care-card-header">
        <h3 class="care-card-title">📅 保険・税金・点検の期限メモ (${stats.deadlines.length})</h3>
        <button type="button" class="care-mini-btn" data-action="add-deadline">＋ 期限追加</button>
      </div>
      ${deadlinesListHtml}
    </section>
  `;

  const currentMonthMaintLogs = stats.maintLogsDesc.filter(
    (log) => getYearMonthKey(log.recorded_at) === currentMonthKey
  );
  const otherMonthMaintCount = stats.maintLogsDesc.length - currentMonthMaintLogs.length;

  let logsSectionHtml = '';
  if (stats.maintLogsDesc.length === 0) {
    logsSectionHtml = `
      <div class="empty-state">
        <div class="empty-state-icon">🔧</div>
        <h3>メンテナンス記録がまだありません</h3>
        <p>オイル交換・タイヤ・修理などを写真付きで残しておけます。</p>
        <button type="button" class="btn btn-primary" data-action="add-maint">＋ 最初の記録を追加</button>
      </div>
    `;
  } else {
    const currentLogsHtml =
      currentMonthMaintLogs.length > 0
        ? currentMonthMaintLogs.map((log) => buildMaintenanceLogCardHtml(bike, log)).join('')
        : `<div class="fuel-month-empty-card">${escapeHtml(currentMonthLabel)}のメンテナンス・修理記録はまだありません</div>`;

    const seeAllMeta =
      otherMonthMaintCount > 0
        ? `（他 ${otherMonthMaintCount}件・カテゴリ別）`
        : `（カテゴリ別・全${stats.maintLogsDesc.length}件）`;

    logsSectionHtml = `
      ${currentLogsHtml}
      <button type="button" class="fuel-see-all-btn" data-action="open-all-maint-logs">
        <span>全て見る<span class="fuel-see-all-meta">${escapeHtml(seeAllMeta)}</span></span>
        <span class="fuel-see-all-arrow">→</span>
      </button>
    `;
  }

  const oilCapacity = (bike.oil_capacity || '').trim();
  const oilViscosity = (bike.oil_viscosity || '').trim();
  const oilFilterCode = (bike.oil_filter_code || '').trim();
  const hasOilSpec = Boolean(oilCapacity || oilViscosity || oilFilterCode);

  return `
    <div class="kpi-grid">
      <div class="kpi-card is-highlight">
        <div class="kpi-label">累計メンテナンス・カスタム費</div>
        <div class="kpi-value">${formatCurrency(stats.totalMaintenanceCost, bike.currency)}</div>
        <div class="kpi-sub">
          ${
            stats.totalCustomCost > 0
              ? `整備 ${formatCurrency(stats.totalPureMaintenanceCost, bike.currency)} / カスタム ${formatCurrency(stats.totalCustomCost, bike.currency)}`
              : `全 ${stats.maintLogsDesc.length} 件の整備・修理`
          }
        </div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">前回オイル交換から</div>
        <div class="kpi-value">${stats.distanceSinceLastOil != null ? `${formatNumber(stats.distanceSinceLastOil, 1)} <small>km</small>` : '未記録'}</div>
        <div class="kpi-sub">${stats.lastOilLog ? `前回 ${formatNumber(stats.lastOilLog.odometer, 0)} km時` : 'エンジンオイル交換を連動すると算出'}</div>
      </div>
    </div>

    <section class="card oil-tracker-card">
      <div class="oil-tracker-top">
        <div class="oil-tracker-title-col">
          <div class="kpi-label" style="margin-bottom:2px;">オイル交換トラッカー（目安 ${formatNumber(interval)} km）</div>
          <div style="font-size:12.5px;color:#475569;">
            ${
              stats.lastOilLog
                ? `前回施工: ${escapeHtml(formatDate(stats.lastOilLog.recorded_at))}（ODO ${formatNumber(stats.lastOilLog.odometer, 1)} km）`
                : '記録時の「トラッカー自動連動 → エンジンオイル交換」で自動カウントします'
            }
          </div>
        </div>
        <div class="oil-tracker-actions">
          <span class="oil-status-badge ${oilBadgeCls}">${escapeHtml(oilBadgeText)}</span>
          <button type="button" class="care-inline-edit" data-action="edit-oil-spec">
            ${hasOilSpec ? '仕様編集' : '＋ 仕様登録'}
          </button>
        </div>
      </div>
      ${
        stats.recommendOilFilterNext
          ? `<div class="oil-filter-rec-banner" role="status">🔧 次回はエレメントも交換推奨（前回オイルのみ交換）</div>`
          : isCar && stats.lastOilLog && stats.lastOilFilterChanged
            ? `<div class="oil-filter-done-note">✓ 前回オイルエレメント同時交換済み</div>`
            : ''
      }
      ${
        hasOilSpec
          ? `
        <div class="spec-inline-strip">
          ${oilViscosity ? `<span class="spec-inline-chip">🧪 指定粘度: ${escapeHtml(oilViscosity)}</span>` : ''}
          ${oilFilterCode ? `<span class="spec-inline-chip">🔩 ${isCar ? 'エレメント' : 'フィルター'}: ${escapeHtml(oilFilterCode)}</span>` : ''}
          ${oilCapacity ? `<span class="spec-inline-chip">🛢️ オイル規定量: ${escapeHtml(oilCapacity)}</span>` : ''}
        </div>
      `
          : ''
      }
      <div class="progress-track">
        <div class="progress-fill ${oilBadgeCls}" style="width:${oilProgressPct}%"></div>
      </div>
    </section>

    ${tiresCardHtml}
    ${customTrackersCardHtml}
    ${tipsCardHtml}
    ${deadlinesCardHtml}

    <div class="section-header">
      <h3 class="section-title">${stats.maintLogsDesc.length > 0 ? `メンテナンス・修理履歴（${escapeHtml(currentMonthLabel)}）` : 'メンテナンス・修理履歴'}</h3>
      <button type="button" class="section-action" data-action="add-maint">＋ 整備追加</button>
    </div>

    <div class="log-list">${logsSectionHtml}</div>
  `;
}

// ============================================================================
// 2. 全体サマリー画面（生活拠点通貨ごとの合算 ＋ 他通貨プルダウン換算枠）
// ============================================================================
function buildMonthlyCostSeriesForBike(bike, period = 'all') {
  if (!bike) {
    return {
      months: [],
      totalFuel: 0,
      totalPureMaint: 0,
      totalCustom: 0,
      totalRentalFee: 0,
      totalCost: 0,
      fuelCount: 0,
      maintCount: 0,
      customCount: 0,
    };
  }
  const now = new Date();
  let cutoffMs = null;
  if (period === '6m') {
    cutoffMs = new Date(now.getFullYear(), now.getMonth() - 5, 1).getTime();
  } else if (period === '12m') {
    cutoffMs = new Date(now.getFullYear(), now.getMonth() - 11, 1).getTime();
  }

  const bucketMap = new Map();
  const addToMonth = (isoStr, kind, amount) => {
    const amt = Number(amount) || 0;
    if (!isoStr || amt <= 0) return;
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return;
    if (cutoffMs != null && d.getTime() < cutoffMs) return;
    const y = d.getFullYear();
    const m = d.getMonth() + 1;
    const key = `${y}-${String(m).padStart(2, '0')}`;
    if (!bucketMap.has(key)) {
      bucketMap.set(key, {
        key,
        year: y,
        month: m,
        label: `${y}年${m}月`,
        shortLabel: `${m}月`,
        fuel: 0,
        maint: 0,
        custom: 0,
        total: 0,
      });
    }
    const row = bucketMap.get(key);
    row[kind] += amt;
    row.total += amt;
  };

  let totalFuel = 0;
  let totalPureMaint = 0;
  let totalCustom = 0;
  let fuelCount = 0;
  let maintCount = 0;
  let customCount = 0;

  for (const log of state.fuelLogs) {
    if (log.bike_id !== bike.id) continue;
    const d = new Date(log.recorded_at);
    if (cutoffMs != null && !Number.isNaN(d.getTime()) && d.getTime() < cutoffMs) continue;
    const amt = Number(log.amount) || 0;
    totalFuel += amt;
    fuelCount += 1;
    addToMonth(log.recorded_at, 'fuel', amt);
  }
  for (const log of state.maintenanceLogs) {
    if (log.bike_id !== bike.id) continue;
    const d = new Date(log.recorded_at);
    if (cutoffMs != null && !Number.isNaN(d.getTime()) && d.getTime() < cutoffMs) continue;
    const amt = Number(log.amount) || 0;
    if (log.category === 'custom' || log.category === 'カスタム・パーツ取付') {
      totalCustom += amt;
      customCount += 1;
      addToMonth(log.recorded_at, 'custom', amt);
    } else {
      totalPureMaint += amt;
      maintCount += 1;
      addToMonth(log.recorded_at, 'maint', amt);
    }
  }
  let rentalFee = 0;
  if (bike.ownership_type === 'rental') {
    const sessions = extractRentalSessions(bike.rental_info);
    for (const rs of sessions) {
      const fee = Number(rs.base_fee) || 0;
      rentalFee += fee;
      if (fee > 0 && rs.start_date) {
        addToMonth(rs.start_date, 'maint', fee);
      }
    }
  }

  const months = Array.from(bucketMap.values()).sort((a, b) => a.key.localeCompare(b.key));
  return {
    months,
    totalFuel,
    totalPureMaint,
    totalCustom,
    totalRentalFee: rentalFee,
    totalCost: totalFuel + totalPureMaint + totalCustom + rentalFee,
    fuelCount,
    maintCount,
    customCount,
  };
}

function buildSummaryViewHtml() {
  const ratesMap = normalizeExchangeRates(
    state.settings.exchange_rates,
    state.settings.ntd_to_jpy_rate
  );
  const homeCurrencies = normalizeHomeCurrencies(state.settings.home_currencies, ['JPY']);
  const otherCurrencies = CURRENCY_ORDER.filter((c) => !homeCurrencies.includes(c));
  const ownershipTab = state.summaryOwnershipTab === 'rental' ? 'rental' : 'owned';
  const isRentalMode = ownershipTab === 'rental';

  const ownedOrdered = getVehiclesByOwnership('owned');
  const rentalOrdered = getVehiclesByOwnership('rental');
  const ownedCount = ownedOrdered.length;
  const rentalCount = rentalOrdered.length;
  const tabBikes = isRentalMode ? rentalOrdered : ownedOrdered;

  const selectedSingleBike =
    state.summaryBikeFilterId && state.summaryBikeFilterId !== 'all'
      ? tabBikes.find((b) => b.id === state.summaryBikeFilterId) || null
      : null;

  // 所有区分切り替えサブタブ（記録タブと同じ白カード＋テーマカラーアンダーバー／2色時は斜めストライプ）
  const ownershipSubTabsHtml = `
    <div class="sub-tabs summary-sub-tabs" role="tablist" aria-label="集計対象の切り替え">
      <button type="button" class="sub-tab-btn ${!isRentalMode ? 'is-active' : ''}" data-summary-ownership="owned" role="tab" aria-selected="${!isRentalMode}">
        <span>愛車</span>
        <span class="tab-count">${ownedCount}</span>
      </button>
      <button type="button" class="sub-tab-btn ${isRentalMode ? 'is-active' : ''}" data-summary-ownership="rental" role="tab" aria-selected="${isRentalMode}">
        <span>レンタル / 代車</span>
        <span class="tab-count">${rentalCount}</span>
      </button>
    </div>
  `;

  // 全車両比較 ⇄ 車両別サマリー 切り替えピル（既存ピルデザイン完全統一）
  const summaryBikePillsHtml =
    tabBikes.length > 0
      ? `
    <div class="bike-switcher-wrap" aria-label="車両別サマリー切り替え">
      <button type="button" class="bike-pill ${!selectedSingleBike ? 'is-active' : ''}" data-summary-bike-filter="all">
        <span class="bike-pill-label">すべて（比較）</span>
      </button>
      ${tabBikes
        .map((b) => {
          const isSelected = Boolean(selectedSingleBike && selectedSingleBike.id === b.id);
          const pillTheme = getBikePillThemeConfig(b);
          const isEntering = isSelected && state.justActivatedPillKey === `summary:${b.id}`;
          return `
            <button type="button" class="bike-pill is-vehicle-pill ${pillTheme.className} ${isSelected ? 'is-active' : ''} ${isEntering ? 'is-bar-entering' : ''}" data-summary-bike-filter="${escapeHtml(b.id)}" style="${pillTheme.styleAttr}">
              <span class="bike-pill-inner">
                <span class="bike-pill-label">${escapeHtml(b.name)}</span>
                <span class="bike-pill-bar-track" aria-hidden="true"><span class="bike-pill-bar"></span></span>
              </span>
            </button>
          `;
        })
        .join('')}
    </div>
  `
      : '';

  // ---- 車両別サマリー表示時 ----
  if (selectedSingleBike) {
    const bike = selectedSingleBike;
    const bikeStats = calculateBikeStats(bike, state.fuelLogs, state.maintenanceLogs, state.tripLogs);
    const activePeriod = ['6m', '12m', 'all'].includes(state.summaryPeriod)
      ? state.summaryPeriod
      : 'all';
    const monthly = buildMonthlyCostSeriesForBike(bike, activePeriod);
    const curr = normalizeCurrencyCode(bike.currency, 'JPY');
    const currMeta = getCurrencyMeta(curr);
    const cardStyle = buildManageCardStyleAttr(bike);
    const bikeSubHeader = [bike.manufacturer, bike.model_year_code]
      .filter((s) => Boolean((s || '').trim()))
      .join(' • ');
    const periodLabel =
      activePeriod === '6m' ? '直近6ヶ月' : activePeriod === '12m' ? '直近1年' : '全期間';
    const runningCost = monthly.totalFuel + monthly.totalPureMaint + monthly.totalRentalFee;
    const distanceVal = isRentalMode ? bikeStats.rentalSummary.distance : bikeStats.totalDistance;

    return `
      ${ownershipSubTabsHtml}
      ${summaryBikePillsHtml}

      <div class="sub-tabs summary-period-tabs" role="tablist" aria-label="集計期間の切り替え">
        <button type="button" class="sub-tab-btn ${activePeriod === '6m' ? 'is-active' : ''}" data-summary-period="6m" role="tab" aria-selected="${activePeriod === '6m'}">
          <span>直近6ヶ月</span>
        </button>
        <button type="button" class="sub-tab-btn ${activePeriod === '12m' ? 'is-active' : ''}" data-summary-period="12m" role="tab" aria-selected="${activePeriod === '12m'}">
          <span>直近1年</span>
        </button>
        <button type="button" class="sub-tab-btn ${activePeriod === 'all' ? 'is-active' : ''}" data-summary-period="all" role="tab" aria-selected="${activePeriod === 'all'}">
          <span>全期間</span>
        </button>
      </div>

      <section class="card summary-vehicle-hero-card" style="${cardStyle};${buildSummaryHeroStyleAttr(bike)}">
        <div class="bike-manage-accent-bar" aria-hidden="true"></div>
        <div class="summary-vehicle-hero-body">
          <div class="summary-vehicle-hero-head">
            <div>
              ${bikeSubHeader ? `<div class="card-maker-label">${escapeHtml(bikeSubHeader)}</div>` : ''}
              <h3 class="summary-vehicle-hero-title">${escapeHtml(bike.name)}</h3>
            </div>
            <span class="log-tag">${currMeta.flag} ${currMeta.code} ・ ${periodLabel}</span>
          </div>
          <div class="summary-vehicle-total-row">
            <span class="summary-vehicle-total-label">期間累計コスト</span>
            <strong class="summary-vehicle-total-val">${formatCurrency(Math.round(monthly.totalCost), curr)}</strong>
          </div>
          <div class="summary-vehicle-kpi-grid">
            <div class="summary-vehicle-kpi-tile">
              <span class="kpi-label summary-label-with-icon">${renderUiIcon('fuel', 'summary-accent-icon')}<span>燃料代 (${monthly.fuelCount}件)</span></span>
              <strong>${formatCurrency(Math.round(monthly.totalFuel), curr)}</strong>
            </div>
            <div class="summary-vehicle-kpi-tile">
              <span class="kpi-label summary-label-with-icon">${isRentalMode ? `${renderUiIcon('key', 'summary-accent-icon')}<span>レンタル基本料金</span>` : `${renderUiIcon('wrench', 'summary-accent-icon')}<span>維持費 (${monthly.maintCount}件)</span>`}</span>
              <strong>${formatCurrency(Math.round(isRentalMode ? monthly.totalRentalFee : monthly.totalPureMaint), curr)}</strong>
            </div>
            ${
              !isRentalMode
                ? `
            <div class="summary-vehicle-kpi-tile">
              <span class="kpi-label summary-label-with-icon">${renderUiIcon('sparkle', 'summary-accent-icon')}<span>カスタム・パーツ費 (${monthly.customCount}件)</span></span>
              <strong>${formatCurrency(Math.round(monthly.totalCustom), curr)}</strong>
            </div>
            <div class="summary-vehicle-kpi-tile">
              <span class="kpi-label summary-label-with-icon">${renderUiIcon('shield', 'summary-accent-icon')}<span>純粋な維持費計</span></span>
              <strong>${formatCurrency(Math.round(runningCost), curr)}</strong>
            </div>
            `
                : ''
            }
            <div class="summary-vehicle-kpi-tile">
              <span class="kpi-label">総走行距離</span>
              <strong>${formatNumber(distanceVal, 1)} <small class="summary-unit-accent">km</small></strong>
            </div>
            <div class="summary-vehicle-kpi-tile">
              <span class="kpi-label">平均燃費 / コスト</span>
              <strong>${bikeStats.avgKmPerLiter != null ? `${formatNumber(bikeStats.avgKmPerLiter, 1)} <small class="summary-unit-accent">km/L</small>` : '-'}${bikeStats.avgCostPerKm != null ? ` <span class="summary-unit-sub">${formatCurrency(bikeStats.avgCostPerKm, curr, 2)}<small class="summary-unit-accent">/km</small></span>` : ''}</strong>
            </div>
          </div>
        </div>
      </section>

      <section class="card chart-card summary-chart-card" id="summary-monthly-chart-container"></section>
    `;
  }

  // ---- 全車両比較モード（デフォルト） ----
  // 現在の所有区分（愛車 / レンタル）における通貨別台数カウント
  const countByCurrency = {};
  for (const code of CURRENCY_ORDER) countByCurrency[code] = 0;
  for (const b of tabBikes) {
    const code = normalizeCurrencyCode(b.currency, 'JPY');
    countByCurrency[code] = (countByCurrency[code] || 0) + 1;
  }
  const otherTotalCount = otherCurrencies.reduce((sum, c) => sum + (countByCurrency[c] || 0), 0);

  // 表示中の枠を決定（デフォルトは設定で選んだ1番目の生活拠点通貨）
  const activeSlot =
    state.summarySelectedSlot === 'other' && otherCurrencies.length > 0
      ? 'other'
      : state.summarySelectedSlot && homeCurrencies.includes(state.summarySelectedSlot)
        ? state.summarySelectedSlot
        : homeCurrencies[0];

  const isOtherMode = activeSlot === 'other';

  // 他通貨枠で選択中の「対象他通貨」と「換算先の生活拠点通貨」
  const activeOtherSource =
    state.summaryOtherSourceCurrency !== 'ALL' &&
    otherCurrencies.includes(state.summaryOtherSourceCurrency)
      ? state.summaryOtherSourceCurrency
      : 'ALL';
  const convertToHome =
    state.summaryOtherConvertTo && homeCurrencies.includes(state.summaryOtherConvertTo)
      ? state.summaryOtherConvertTo
      : homeCurrencies[0];

  const targetCurrency = isOtherMode ? convertToHome : activeSlot;
  const targetMeta = getCurrencyMeta(targetCurrency);
  const currencyFilter = isOtherMode
    ? activeOtherSource === 'ALL'
      ? otherCurrencies
      : activeOtherSource
    : activeSlot;

  const orderedBikesForSummary = [...ownedOrdered, ...rentalOrdered];
  const summary = calculateOverallSummary(
    orderedBikesForSummary,
    state.fuelLogs,
    state.maintenanceLogs,
    targetCurrency,
    ratesMap,
    ownershipTab,
    state.tripLogs,
    currencyFilter
  );

  const formatSummaryMoney = (val) => {
    const rounded = targetMeta.decimals > 0 ? Math.round(val * 100) / 100 : Math.round(val);
    return formatCurrency(rounded, targetCurrency);
  };

  // 切り替えバー（設定順の生活拠点通貨ボタン ＋ 他通貨枠）
  const slotButtonsHtml = [
    ...homeCurrencies.map((code, idx) => {
      const m = CURRENCIES[code];
      const cnt = countByCurrency[code] || 0;
      return `
        <button type="button" class="currency-switch-btn ${activeSlot === code ? 'is-active' : ''}" data-summary-slot="${code}">
          <span>${m.flag} ${code}</span>
          <small class="currency-switch-cnt">${cnt}台${idx === 0 && homeCurrencies.length > 1 ? '・主' : ''}</small>
        </button>
      `;
    }),
    ...(otherCurrencies.length > 0
      ? [
          `
        <button type="button" class="currency-switch-btn is-other-slot ${isOtherMode ? 'is-active' : ''}" data-summary-slot="other">
          <span>他通貨</span>
          <small class="currency-switch-cnt">${otherTotalCount}台</small>
        </button>
      `,
        ]
      : []),
  ].join('');

  // 他通貨枠選択時のみ表示する「対象他通貨プルダウン → 換算先の生活拠点通貨」コントロール
  const otherControlsHtml = isOtherMode
    ? `
      <div class="summary-other-controls">
        <div class="summary-other-field">
          <label for="summary-other-source">対象通貨</label>
          <select id="summary-other-source" class="summary-inline-select">
            <option value="ALL" ${activeOtherSource === 'ALL' ? 'selected' : ''}>他通貨すべて (${otherTotalCount}台)</option>
            ${otherCurrencies
              .map((code) => {
                const m = CURRENCIES[code];
                const cnt = countByCurrency[code] || 0;
                return `<option value="${code}" ${activeOtherSource === code ? 'selected' : ''}>${m.flag} ${code} (${cnt}台)</option>`;
              })
              .join('')}
          </select>
        </div>
        <div class="summary-other-field">
          <label for="summary-other-target">換算先（生活拠点）</label>
          ${
            homeCurrencies.length > 1
              ? `
            <select id="summary-other-target" class="summary-inline-select">
              ${homeCurrencies
                .map((code, idx) => {
                  const m = CURRENCIES[code];
                  return `<option value="${code}" ${convertToHome === code ? 'selected' : ''}>${m.flag} ${code}${idx === 0 ? '（主）' : ''}</option>`;
                })
                .join('')}
            </select>
          `
              : `<div class="summary-other-fixed-target">${targetMeta.flag} ${targetMeta.code} に換算して合算</div>`
          }
        </div>
      </div>
    `
    : '';

  // ヒーロー見出しテキスト
  const scopeNoun = isRentalMode ? 'レンタル/代車' : '愛車';
  let summaryTotalLabel = '';
  if (!isOtherMode) {
    summaryTotalLabel = `${targetMeta.flag} ${targetMeta.code} の${scopeNoun} ${summary.perBike.length} 台の累計総費用（同通貨のみ合算）`;
  } else if (activeOtherSource === 'ALL') {
    summaryTotalLabel = `他通貨の${scopeNoun} ${summary.perBike.length} 台の累計総費用（${targetMeta.code} 換算合算）`;
  } else {
    const srcMeta = getCurrencyMeta(activeOtherSource);
    summaryTotalLabel = `${srcMeta.flag} ${srcMeta.code} の${scopeNoun} ${summary.perBike.length} 台の累計総費用（${targetMeta.code} 換算）`;
  }

  // 全車両比較・内訳バーチャート（各車両固有の theme_primary、白系は #64748B 補正）
  const compareChartHtml = (() => {
    if (summary.perBike.length === 0) return '';
    const totalSum = Math.max(0, summary.totalCombinedConverted || 0);
    const maxBikeVal = Math.max(1, ...summary.perBike.map((i) => Number(i.combinedConverted) || 0));
    const segmentsHtml =
      totalSum > 0
        ? summary.perBike
            .filter((i) => (Number(i.combinedConverted) || 0) > 0)
            .map((item) => {
              const color = getVehicleSummaryChartColor(item.bike);
              const pct = (item.combinedConverted / totalSum) * 100;
              return `<span class="summary-compare-seg" style="width:${pct.toFixed(2)}%;background:${color};" title="${escapeHtml(item.bike.name)}: ${pct.toFixed(1)}%"></span>`;
            })
            .join('')
        : '<span class="summary-compare-seg is-empty" style="width:100%;"></span>';

    const rowsHtml = summary.perBike
      .map((item) => {
        const color = getVehicleSummaryChartColor(item.bike);
        const sharePct = totalSum > 0 ? (item.combinedConverted / totalSum) * 100 : 0;
        const barPct = totalSum > 0 ? Math.max(item.combinedConverted > 0 ? 4 : 0, (item.combinedConverted / maxBikeVal) * 100) : 0;
        return `
          <button type="button" class="summary-compare-row" data-summary-bike-filter="${escapeHtml(item.bike.id)}">
            <div class="summary-compare-row-head">
              <span class="summary-compare-name">
                <span class="summary-compare-swatch" style="background:${color};" aria-hidden="true"></span>
                <span>${escapeHtml(item.bike.name)}</span>
              </span>
              <span class="summary-compare-nums">
                <strong>${formatSummaryMoney(item.combinedConverted)}</strong>
                <small>${sharePct.toFixed(0)}%</small>
              </span>
            </div>
            <div class="summary-compare-track" aria-hidden="true">
              <span class="summary-compare-fill" style="width:${barPct.toFixed(1)}%;background:${color};"></span>
            </div>
          </button>
        `;
      })
      .join('');

    return `
      <section class="card summary-compare-card" aria-label="車両別コスト比較チャート">
        <div class="summary-compare-head">
          <h3 class="summary-compare-title">車両別コスト比較</h3>
          <span class="field-hint">タップで車両別推移を表示</span>
        </div>
        <div class="summary-compare-stack-bar" role="img" aria-label="車両別コスト構成比バー">
          ${segmentsHtml}
        </div>
        <div class="summary-compare-rows">${rowsHtml}</div>
      </section>
    `;
  })();

  // 為替レートバナー（他通貨換算時は実際に使われた通貨のレートを明示表示）
  let rateBannerContentHtml = '';
  if (isOtherMode) {
    const displayCodes =
      summary.includedCurrencies.length > 0
        ? summary.includedCurrencies.filter((c) => c !== targetCurrency)
        : activeOtherSource !== 'ALL'
          ? [activeOtherSource]
          : otherCurrencies.slice(0, 3);
    const rateChips = displayCodes
      .map((code) => {
        const crossRate = convertCurrency(1, code, targetCurrency, ratesMap);
        const dec = crossRate < 1 ? 4 : 2;
        return `<strong>1 ${code} = ${crossRate.toFixed(dec)} ${targetCurrency}</strong>`;
      })
      .join(' / ');
    rateBannerContentHtml = `
      <div>
        適用換算レート: ${rateChips || `<strong>換算対象なし</strong>`}
        <div style="font-size:11px;color:#64748b;">
          ${state.settings.rate_source === 'api' ? '公開API取得レート' : '手動設定レート'}
          ${state.settings.rate_updated_at ? `・${escapeHtml(formatDateTime(state.settings.rate_updated_at))}` : ''}
        </div>
      </div>
      <button type="button" class="rate-banner-link" data-nav="settings">レート・拠点変更</button>
    `;
  } else {
    const homeOrderLabel = homeCurrencies.map((c, i) => `${i + 1}.${c}`).join(' / ');
    rateBannerContentHtml = `
      <div>
        生活拠点通貨: <strong>${escapeHtml(homeOrderLabel)}</strong>
        <div style="font-size:11px;color:#64748b;">
          選択中の ${targetMeta.code} 車両のみ合算中${otherTotalCount > 0 ? `（他通貨に ${otherTotalCount} 台あり）` : ''}
        </div>
      </div>
      <button type="button" class="rate-banner-link" data-nav="settings">拠点・レート設定</button>
    `;
  }

  const bikesBreakdownHtml =
    summary.perBike.length === 0
      ? `
      <div class="empty-state">
        <div class="empty-state-icon">${isRentalMode ? '🔑' : '📊'}</div>
        <h3>
          ${
            isOtherMode
              ? activeOtherSource === 'ALL'
                ? `他通貨の${scopeNoun}はまだありません`
                : `${getCurrencyMeta(activeOtherSource).flag} ${getCurrencyMeta(activeOtherSource).code} の${scopeNoun}はまだありません`
              : `${targetMeta.flag} ${targetMeta.code} の${scopeNoun}はまだありません`
          }
        </h3>
        <p>
          ${
            !isOtherMode && otherTotalCount > 0
              ? `他通貨に登録された車両が ${otherTotalCount} 台あります。上の「他通貨」タブ、または設定画面の生活拠点通貨から確認できます。`
              : isRentalMode
                ? '車両管理の「レンタル / 代車」タブから登録すると、レンタル基本料金と燃料代を合算表示できます。'
                : '該当通貨の車両と記録を追加すると、ここにコスト内訳が表示されます。'
          }
        </p>
      </div>
    `
      : summary.perBike
          .map((item) => {
            const origMeta = getCurrencyMeta(item.originalCurrency);
            const isConverted = item.originalCurrency !== targetCurrency;
            const thumbUrl = getBikeCoverUrl(item.bike);
            const r = item.rentalSummary;
            const rentalPeriod =
              isRentalMode && (r?.start_date || r?.end_date)
                ? `${(r.start_date || '').replace(/-/g, '/')} 〜 ${(r.end_date || '').replace(/-/g, '/')}`
                : '';
            const cardStyle = buildManageCardStyleAttr(item.bike);

            return `
              <article class="card summary-bike-card has-theme-bar" style="${cardStyle}">
                <div class="bike-manage-accent-bar" aria-hidden="true"></div>
                <div class="summary-bike-card-inner">
                  <div class="summary-bike-top">
                    <div class="summary-bike-identity">
                      ${
                        thumbUrl
                          ? `<div class="summary-bike-thumb-wrap"><img class="summary-bike-thumb" src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(item.bike.name)}" style="${getCoverImageStyle(item.bike)}" /></div>`
                          : ''
                      }
                      <div style="min-width:0;flex:1;">
                        ${item.bike.manufacturer ? `<div class="card-maker-label">${escapeHtml(item.bike.manufacturer)}</div>` : ''}
                        <h3 class="summary-bike-name">
                          ${escapeHtml(item.bike.name)}
                        </h3>
                        <div class="log-meta-strip" style="margin-top:3px;">
                          <span class="log-tag">${origMeta.flag} ${origMeta.code}</span>
                          <span>走行 ${formatNumber(item.totalDistance, 1)} <small class="summary-unit-accent">km</small></span>
                          ${item.avgKmPerLiter != null ? `<span>平均 ${formatNumber(item.avgKmPerLiter, 1)} <small class="summary-unit-accent">km/L</small></span>` : ''}
                          ${rentalPeriod ? `<span>📅 ${escapeHtml(rentalPeriod)}</span>` : ''}
                        </div>
                      </div>
                    </div>
                    <div class="summary-bike-total">
                      <strong>${formatSummaryMoney(item.combinedConverted)}</strong>
                      ${isConverted ? `<small>元額 ${formatCurrency(item.combinedOriginal, item.originalCurrency)}</small>` : `<small>換算なし</small>`}
                    </div>
                  </div>

                  <div class="summary-bike-grid">
                    <div>
                      <span class="kpi-label summary-label-with-icon">${renderUiIcon('fuel', 'summary-accent-icon')}<span>燃料代 (${item.fuelCount}件)</span></span>
                      <strong>${formatSummaryMoney(item.fuelConverted)}</strong>
                      ${isConverted ? `<span class="orig-sub">元額: ${formatCurrency(item.fuelOriginal, item.originalCurrency)}</span>` : ''}
                    </div>
                    <div>
                      <span class="kpi-label summary-label-with-icon">${isRentalMode ? `${renderUiIcon('key', 'summary-accent-icon')}<span>レンタル基本料金</span>` : `${renderUiIcon('wrench', 'summary-accent-icon')}<span>純粋な維持費 (${item.pureMaintCount}件)</span>`}</span>
                      <strong>${formatSummaryMoney(isRentalMode ? item.secondaryConverted : item.pureMaintConverted)}</strong>
                      ${isConverted ? `<span class="orig-sub">元額: ${formatCurrency(isRentalMode ? item.secondaryOriginal : item.pureMaintOriginal, item.originalCurrency)}</span>` : ''}
                    </div>
                  </div>
                  ${
                    !isRentalMode
                      ? `
                    <div class="summary-bike-custom-row">
                      <div class="summary-bike-custom-left">
                        <span class="summary-label-with-icon">${renderUiIcon('sparkle', 'summary-accent-icon')}<span>カスタム・パーツ費 (${item.customCount}件)</span></span>
                      </div>
                      <div class="summary-bike-custom-right">
                        <strong>${formatSummaryMoney(item.customConverted)}</strong>
                        ${isConverted ? `<span class="orig-sub">元額: ${formatCurrency(item.customOriginal, item.originalCurrency)}</span>` : ''}
                      </div>
                    </div>
                  `
                      : ''
                  }
                </div>
              </article>
            `;
          })
          .join('');

  const selectedSummaryHeroBike =
    state.summaryBikeFilterId && state.summaryBikeFilterId !== 'all'
      ? orderedBikesForSummary.find((b) => b.id === state.summaryBikeFilterId) || null
      : null;
  const summaryHeroClass = selectedSummaryHeroBike
    ? 'summary-hero is-vehicle-summary'
    : 'summary-hero is-compare-neutral';
  const summaryHeroStyleAttr = selectedSummaryHeroBike
    ? ` style="${buildSummaryHeroStyleAttr(selectedSummaryHeroBike)}"`
    : '';

  return `
    ${ownershipSubTabsHtml}
    ${summaryBikePillsHtml}

    <section class="${summaryHeroClass}"${summaryHeroStyleAttr}>
      <div class="summary-toggle-row is-multi" role="tablist" aria-label="生活拠点通貨と他通貨の切り替え">
        ${slotButtonsHtml}
      </div>

      ${otherControlsHtml}

      <div class="summary-total-label">${escapeHtml(summaryTotalLabel)}</div>
      <div class="summary-total-value">${formatSummaryMoney(summary.totalCombinedConverted)}</div>

      ${
        isRentalMode
          ? `
        <div class="summary-split">
          <div class="summary-split-item">
            <span class="summary-label-with-icon">${renderUiIcon('fuel', 'summary-accent-icon is-hero-icon')}<span>累計燃料代</span></span>
            <strong>${formatSummaryMoney(summary.totalFuelConverted)}</strong>
          </div>
          <div class="summary-split-item">
            <span class="summary-label-with-icon">${renderUiIcon('key', 'summary-accent-icon is-hero-icon')}<span>累計レンタル基本料金</span></span>
            <strong>${formatSummaryMoney(summary.totalSecondaryConverted)}</strong>
          </div>
        </div>
      `
          : `
        <div class="summary-split is-2x2">
          <div class="summary-split-item">
            <span class="summary-label-with-icon">${renderUiIcon('fuel', 'summary-accent-icon is-hero-icon')}<span>累計燃料代</span></span>
            <strong>${formatSummaryMoney(summary.totalFuelConverted)}</strong>
          </div>
          <div class="summary-split-item">
            <span class="summary-label-with-icon">${renderUiIcon('wrench', 'summary-accent-icon is-hero-icon')}<span>維持費（整備・消耗品）</span></span>
            <strong>${formatSummaryMoney(summary.totalPureMaintConverted)}</strong>
          </div>
          <div class="summary-split-item is-custom">
            <span class="summary-label-with-icon">${renderUiIcon('sparkle', 'summary-accent-icon is-hero-icon')}<span>カスタム・パーツ費</span></span>
            <strong>${formatSummaryMoney(summary.totalCustomConverted)}</strong>
          </div>
          <div class="summary-split-item is-running">
            <span class="summary-label-with-icon">${renderUiIcon('shield', 'summary-accent-icon is-hero-icon')}<span>純粋な維持費計（燃料＋整備）</span></span>
            <strong>${formatSummaryMoney(summary.totalRunningConverted)}</strong>
          </div>
        </div>
      `
      }
    </section>

    ${compareChartHtml}

    <div class="rate-banner">
      ${rateBannerContentHtml}
    </div>

    <div class="section-header">
      <h3 class="section-title">${isRentalMode ? 'レンタル / 代車別コスト内訳' : '車両別コスト内訳'}</h3>
      <span class="field-hint">総走行 ${formatNumber(summary.totalDistanceAll, 1)} <small class="summary-unit-accent">km</small></span>
    </div>

    <div class="log-list">${bikesBreakdownHtml}</div>
  `;
}

// ============================================================================
// 2.5 旅・お出かけ画面（旅一覧 / 車両フィルター / 詳細・自動給油連携・タイムライン）
// ============================================================================
function formatTripPeriod(startDate, endDate, days) {
  const s = (startDate || '').replace(/-/g, '/');
  const e = (endDate || '').replace(/-/g, '/');
  if (!s) return '';
  const daysSuffix = days === 1 ? '（日帰り）' : days != null ? `（${days}日間）` : '';
  if (!e || s === e) return `${s}${daysSuffix}`;
  const shortEnd = s.slice(0, 5) === e.slice(0, 5) ? e.slice(5) : e;
  return `${s} 〜 ${shortEnd}${daysSuffix}`;
}

function combineTripMeta({
  spots = [],
  expenses = [],
  linkedFuels = [],
  tripOnlyFuels = [],
  costOverrides = [],
  distanceMeta = null,
  coverMeta = null,
  splitConfig = null,
  routeMeta = null,
}) {
  return [
    ...spots,
    ...expenses,
    ...linkedFuels,
    ...tripOnlyFuels,
    ...costOverrides,
    ...(distanceMeta ? [distanceMeta] : []),
    ...(coverMeta ? [coverMeta] : []),
    ...(splitConfig ? [splitConfig] : []),
    ...(routeMeta ? [routeMeta] : []),
  ];
}

function rebuildTripSpotsWithPatch(trip, patch = {}) {
  const current = splitTripSpotsAndExpenses(trip);
  return combineTripMeta({
    spots: patch.spots !== undefined ? patch.spots : current.spots,
    expenses: patch.expenses !== undefined ? patch.expenses : current.expenses,
    linkedFuels: patch.linkedFuels !== undefined ? patch.linkedFuels : current.linkedFuels,
    tripOnlyFuels: patch.tripOnlyFuels !== undefined ? patch.tripOnlyFuels : current.tripOnlyFuels,
    costOverrides: patch.costOverrides !== undefined ? patch.costOverrides : current.costOverrides,
    distanceMeta: patch.distanceMeta !== undefined ? patch.distanceMeta : current.distanceMeta,
    coverMeta: patch.coverMeta !== undefined ? patch.coverMeta : current.coverMeta,
    splitConfig: patch.splitConfig !== undefined ? patch.splitConfig : current.splitConfig,
    routeMeta: patch.routeMeta !== undefined ? patch.routeMeta : current.routeMeta,
  });
}

function buildTripAlbumPageHtml(trip) {
  const bike = state.bikes.find((b) => b.id === trip.bike_id) || null;
  const stats = calculateTripStats(trip, bike, state.fuelLogs, state.maintenanceLogs);
  const periodLabel = formatTripPeriod(stats.startDate, stats.endDate, stats.days);
  const albumPhotos = stats.spots.flatMap((s) =>
    getSpotPhotoPaths(s)
      .map((photoPath, photoIndex) => ({
        spot: s,
        photoPath,
        photoIndex,
        url: getResolvedThumbUrl(photoPath),
      }))
      .filter((entry) => Boolean(entry.url))
  );

  return `
    <div class="fuel-all-header trip-album-page-header">
      <div class="fuel-all-header-left">
        <button type="button" class="fuel-back-btn" data-action="close-trip-album-page">← 戻る</button>
        <div class="fuel-all-title-wrap">
          <h3 class="fuel-all-title">旅のアルバム (${albumPhotos.length}枚)</h3>
          <div class="fuel-all-sub">${escapeHtml(trip.title)}${periodLabel ? ` ・ ${escapeHtml(periodLabel)}` : ''}</div>
        </div>
      </div>
      <button type="button" class="section-action" data-action="add-trip-spot">＋ 追加</button>
    </div>

    ${
      albumPhotos.length === 0
        ? `
      <div class="empty-state">
        <div class="empty-state-icon">🖼️</div>
        <h3>アルバムにまだ写真がありません</h3>
        <p>右上の「＋ 追加」から写真を複数枚まとめて登録できます。</p>
        <button type="button" class="btn btn-primary btn-sm" data-action="add-trip-spot">＋ 写真を追加</button>
      </div>
    `
        : `
      <div class="trip-album-full-grid" role="list" aria-label="旅のアルバム一覧">
        ${albumPhotos
          .map(
            ({ spot: s, photoIndex, url: pUrl }) => `
              <button type="button" class="trip-album-full-tile" role="listitem" data-open-spot-lightbox="${escapeHtml(s.id)}" data-photo-index="${photoIndex}" aria-label="${escapeHtml(s.place_name || '旅の写真')}を拡大">
                <img src="${escapeHtml(pUrl)}" alt="${escapeHtml(s.place_name || '旅の写真')}" loading="lazy" />
              </button>
            `
          )
          .join('')}
      </div>
    `
    }
  `;
}

function buildTripDetailViewHtml(trip) {
  if (state.activeTripAlbumView) {
    return buildTripAlbumPageHtml(trip);
  }
  const bike = state.bikes.find((b) => b.id === trip.bike_id) || null;
  const currency = bike?.currency || 'JPY';
  const bikeTheme = getThemeColorMeta(bike);
  const resolvedBikeTheme = resolveBikeTheme(bike);
  const bikeThemeFinish = resolvedBikeTheme?.finish || 'gloss';
  const stats = calculateTripStats(trip, bike, state.fuelLogs, state.maintenanceLogs, {
    exchangeRates: state.settings.exchangeRates,
  });
  const periodLabel = formatTripPeriod(stats.startDate, stats.endDate, stats.days);
  const bikeDisplayName = bike
    ? `${bike.manufacturer ? `${bike.manufacturer} ` : ''}${bike.name}`
    : '削除済み車両';
  const hasValidRouteUrl = Boolean(trip.route_url && /^https?:\/\//i.test(trip.route_url));
  const ownerFlag = isTripOwner(trip);
  const participants = getTripParticipants(trip);
  const memberCount = Math.max(1, participants.length);
  const perPersonCost = Math.round(stats.tripTotalCost / memberCount);
  const activeTab =
    state.activeTripDetailTab === 'cost'
      ? 'cost'
      : state.activeTripDetailTab === 'map'
        ? 'map'
        : 'memories';

  const albumPhotos = stats.spots.flatMap((s) =>
    getSpotPhotoPaths(s)
      .map((photoPath, photoIndex) => ({
        spot: s,
        photoPath,
        photoIndex,
        url: getResolvedThumbUrl(photoPath),
      }))
      .filter((entry) => Boolean(entry.url))
  );
  const albumLimit = 6;
  const visibleAlbumPhotos = albumPhotos.slice(0, albumLimit);

  // 左タブ：参加者・旅のアルバム・タイムライン（思い出・共有）
  const participantsChipsHtml = participants
    .map((p) => {
      const prof = getProfileDisplay(p.user_id, p.email);
      const isSelf = state.user?.id && String(p.user_id) === String(state.user.id);
      return `
        <div class="trip-member-chip ${p.isOwner ? 'is-owner' : ''}">
          ${buildUserAvatarHtml(prof, 'sm')}
          <div class="trip-member-chip-text">
            <span class="trip-member-chip-name">${escapeHtml(prof.displayName)}</span>
            ${
              p.isOwner
                ? '<span class="trip-member-chip-role">作成者</span>'
                : isSelf
                  ? '<span class="trip-member-chip-role">あなた</span>'
                  : ''
            }
          </div>
        </div>
      `;
    })
    .join('');

  const isMembersExpanded = state.tripMembersExpandedIds.has(trip.id);
  const pendingInviteCount = getTripMembersForTrip(trip.id).filter(
    (m) => m.status === 'pending'
  ).length;
  const participantsCardHtml =
    memberCount <= 1
      ? `
    <section class="card trip-members-card is-solo">
      <div class="care-card-header">
        <h3 class="care-card-title">参加メンバー${pendingInviteCount > 0 ? ` <span class="trip-members-pending-tag">招待中 ${pendingInviteCount}</span>` : ''}</h3>
        <button type="button" class="care-mini-btn" data-action="share-trip">
          ${ownerFlag ? '＋ 招待 / 管理' : 'メンバー一覧'}
        </button>
      </div>
    </section>
  `
      : `
    <details class="card care-details-card trip-members-details" data-trip-members-details="${escapeHtml(trip.id)}" ${isMembersExpanded ? 'open' : ''}>
      <summary class="care-details-summary">
        <div class="care-details-summary-left">
          <span class="care-details-chevron">▸</span>
          <h3 class="care-card-title">参加メンバー (${memberCount}人${pendingInviteCount > 0 ? ` ・ 招待中 ${pendingInviteCount}` : ''})</h3>
        </div>
        <button type="button" class="care-mini-btn" data-action="share-trip">
          ${ownerFlag ? '＋ 招待 / 管理' : 'メンバー一覧'}
        </button>
      </summary>
      <div class="care-details-content">
        <div class="trip-members-row">
          ${participantsChipsHtml}
        </div>
      </div>
    </details>
  `;

  const albumCardHtml = `
    <section class="card trip-album-card">
      <div class="care-card-header">
        <h3 class="care-card-title">🖼️ 旅のアルバム (${albumPhotos.length}枚)</h3>
        <button type="button" class="care-mini-btn" data-action="add-trip-spot">＋ 写真を追加</button>
      </div>
      ${
        albumPhotos.length === 0
          ? `<p class="care-empty-desc">まだ写真がありません。複数枚まとめて追加して、旅のアルバムを作れます（スポット名なしでもOK）。</p>`
          : `
            <div class="trip-album-grid">
              ${visibleAlbumPhotos
                .map(
                  ({ spot: s, photoIndex, url: pUrl }) => `
                    <button type="button" class="trip-album-tile" data-open-spot-lightbox="${escapeHtml(s.id)}" data-photo-index="${photoIndex}" aria-label="${escapeHtml(s.place_name || '旅の写真')}を拡大">
                      <img src="${escapeHtml(pUrl)}" alt="${escapeHtml(s.place_name || '旅の写真')}" loading="lazy" />
                    </button>
                  `
                )
                .join('')}
            </div>
            ${
              albumPhotos.length > albumLimit
                ? `
              <button type="button" class="trip-album-toggle-btn" data-open-trip-album-page="1">
                すべての写真を見る（全 ${albumPhotos.length}枚） →
              </button>
            `
                : ''
            }
          `
      }
    </section>
  `;

  const spotsTimelineHtml =
    stats.spots.length === 0
      ? `
        <div class="empty-state" style="padding:20px 14px;">
          <div class="empty-state-icon">📸</div>
          <h3>タイムラインがまだありません</h3>
          <p>立ち寄った場所・グルメ・風景の写真だけを気軽に投稿して、旅の思い出をタイムラインで共有できます。</p>
          <button type="button" class="btn btn-primary btn-sm" data-action="add-trip-spot">＋ 最初の写真・スポットを投稿</button>
        </div>
      `
      : `
        <div class="trip-timeline">
          ${stats.spots
            .map((spot, idx) => {
              const spotPhotos = getSpotPhotoPaths(spot)
                .map((p, pIdx) => ({ path: p, pIdx, url: getResolvedThumbUrl(p) }))
                .filter((p) => Boolean(p.url));
              const hasPlaceName = Boolean(spot.place_name);
              const authorHtml = buildAuthorMetaHtml(spot.author_id, spot.author_name, trip.user_id);

              let photosBlockHtml = '';
              if (spotPhotos.length === 1) {
                photosBlockHtml = `
                  <button type="button" class="trip-spot-photo-btn" data-open-spot-lightbox="${escapeHtml(spot.id)}" data-photo-index="${spotPhotos[0].pIdx}" aria-label="${escapeHtml(spot.place_name || '旅の写真')}を拡大表示">
                    <img src="${escapeHtml(spotPhotos[0].url)}" alt="${escapeHtml(spot.place_name || '旅の写真')}" loading="lazy" />
                    <span class="photo-thumb-zoom-hint">🔍 拡大</span>
                  </button>
                `;
              } else if (spotPhotos.length >= 2) {
                const displayPhotos = spotPhotos.slice(0, 4);
                const extraCount = spotPhotos.length - 4;
                const gridCountClass = `is-count-${Math.min(4, spotPhotos.length)}`;
                photosBlockHtml = `
                  <div class="trip-spot-photo-grid ${gridCountClass}">
                    ${displayPhotos
                      .map((p, tileIdx) => {
                        const showMore = extraCount > 0 && tileIdx === 3;
                        return `
                          <button type="button" class="trip-spot-grid-tile ${spotPhotos.length === 3 && tileIdx === 0 ? 'is-tall' : ''}" data-open-spot-lightbox="${escapeHtml(spot.id)}" data-photo-index="${p.pIdx}" aria-label="${escapeHtml(spot.place_name || '旅の写真')} (${tileIdx + 1}/${spotPhotos.length}) を拡大">
                            <img src="${escapeHtml(p.url)}" alt="${escapeHtml(spot.place_name || '旅の写真')}" loading="lazy" />
                            ${showMore ? `<span class="trip-spot-photo-more">+${extraCount}</span>` : ''}
                          </button>
                        `;
                      })
                      .join('')}
                  </div>
                `;
              }

              return `
                <div class="trip-timeline-item">
                  <div class="trip-timeline-rail">
                    <span class="trip-timeline-dot">${idx + 1}</span>
                    ${idx < stats.spots.length - 1 ? '<span class="trip-timeline-line"></span>' : ''}
                  </div>
                  <article class="trip-spot-card ${!hasPlaceName && spotPhotos.length > 0 ? 'is-photo-only' : ''}">
                    <div class="trip-spot-head">
                      <div class="trip-spot-head-left">
                        ${hasPlaceName ? `<h4 class="trip-spot-name">${escapeHtml(spot.place_name)}</h4>` : authorHtml}
                      </div>
                      <div class="trip-spot-actions">
                        ${idx > 0 ? `<button type="button" class="spot-move-btn" data-move-spot="${idx}" data-move-dir="-1" aria-label="上へ移動">↑</button>` : ''}
                        ${idx < stats.spots.length - 1 ? `<button type="button" class="spot-move-btn" data-move-spot="${idx}" data-move-dir="1" aria-label="下へ移動">↓</button>` : ''}
                        <button type="button" class="care-inline-edit" data-edit-trip-spot="${escapeHtml(spot.id)}">編集</button>
                      </div>
                    </div>
                    ${hasPlaceName && authorHtml ? `<div class="trip-spot-author-row">${authorHtml}</div>` : ''}
                    ${spot.memo ? `<p class="trip-spot-memo">${escapeHtml(spot.memo)}</p>` : ''}
                    ${photosBlockHtml}
                  </article>
                </div>
              `;
            })
            .join('')}
        </div>
      `;

  const memoriesTabHtml = `
    ${participantsCardHtml}
    ${albumCardHtml}
    <div class="section-header">
      <h3 class="section-title">📍 タイムライン (${stats.spots.length}件)</h3>
      <button type="button" class="section-action" data-action="add-trip-spot">＋ 投稿する</button>
    </div>
    ${spotsTimelineHtml}
  `;

  // 右タブ：旅の総費用（全員分・1人あたり目安・レンタル料金含む）・高速/駐車場代・燃費/給油連携
  const linkedFuelRowsHtml =
    stats.tripFuelLogs.length === 0
      ? `
        <div class="trip-linked-empty">
          <p>期間中（${escapeHtml(stats.startDate.replace(/-/g, '/'))}〜${escapeHtml(stats.endDate.replace(/-/g, '/'))}）の給油記録はまだありません。翌日など期間外に給油した場合は「期間外を連携」から既存の給油ログを紐づけられます。</p>
          ${
            bike
              ? `
            <div class="trip-fuel-action-row">
              <button type="button" class="care-mini-btn" data-action="link-trip-fuel">🔗 期間外の給油を連携</button>
              <button type="button" class="care-mini-btn" data-add-trip-fuel="${escapeHtml(bike.id)}" data-trip-fuel-date="${escapeHtml(stats.endDate)}">＋ この旅の給油を記録</button>
            </div>
          `
              : ''
          }
        </div>
      `
      : `
        <div class="trip-linked-fuel-list">
          ${stats.tripFuelLogs
            .map((log) => {
              const sourceTagHtml = log.isTripOnly
                ? '<span class="log-tag is-partial">旅専用（履歴未反映）</span>'
                : log.isLinkedOutOfRange
                  ? '<span class="log-tag is-baseline">期間外連携</span>'
                  : '';
              const odoText =
                log.odometer != null ? `ODO ${formatNumber(log.odometer, 1)} km` : 'ODO未入力';
              const actionBtnsHtml = log.isTripOnly
                ? `<button type="button" class="care-inline-edit" data-edit-trip-only-fuel="${escapeHtml(log.id)}">編集</button>`
                : log.isLinkedOutOfRange
                  ? `
                    <button type="button" class="care-inline-edit" data-unlink-trip-fuel="${escapeHtml(log.id)}">解除</button>
                    <button type="button" class="care-inline-edit" data-edit-fuel="${escapeHtml(log.id)}">編集</button>
                  `
                  : `<button type="button" class="care-inline-edit" data-edit-fuel="${escapeHtml(log.id)}">編集</button>`;

              return `
                <div class="trip-linked-fuel-row">
                  <div class="trip-linked-fuel-main">
                    <span class="log-date">${escapeHtml(formatDate(log.recorded_at))}</span>
                    ${sourceTagHtml}
                    <span>${escapeHtml(odoText)}</span>
                    <span>${formatNumber(log.liters, 2)} L</span>
                    ${log.calcStatus === 'calculated' ? `<span class="log-tag is-full">${formatNumber(log.kmPerLiter, 1)} km/L</span>` : ''}
                  </div>
                  <div class="trip-linked-fuel-right">
                    <strong>${formatCurrency(log.amount, currency)}</strong>
                    ${actionBtnsHtml}
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      `;

  const tripCostSubTab =
    state.tripCostSubTab === 'records' || state.tripCostSubTab === 'split'
      ? state.tripCostSubTab
      : 'summary';
  const settlement = calculateTripSettlement(stats);
  const splitMembers = settlement.members;
  const splitMemberNameById = new Map(splitMembers.map((m) => [m.id, m.name]));
  const hasSplitMembers = !settlement.isSolo;
  const tripCostAccentAttr = buildTripAccentStyleAttr(bike);

  // ① サマリービュー：総コスト＋横長スタック割合バー＋3グループカード（タップでカテゴリ小計展開）
  const totalForRatio = Math.max(0, stats.tripTotalCost);
  const fuelPct = totalForRatio > 0 ? Math.round((stats.fuelGroupTotal / totalForRatio) * 100) : 0;
  const transportPct =
    totalForRatio > 0 ? Math.round((stats.transportGroupTotal / totalForRatio) * 100) : 0;
  const stayPct =
    totalForRatio > 0 ? Math.max(0, 100 - fuelPct - transportPct) : 0;

  const isFuelGroupOpen = state.tripSummaryExpandedGroups.has('fuel');
  const isTransportGroupOpen = state.tripSummaryExpandedGroups.has('transport');
  const isStayGroupOpen = state.tripSummaryExpandedGroups.has('stay');

  const summarySubViewHtml = `
    <section class="card trip-cost-summary-hero">
      <div class="trip-cost-top">
        <div>
          <div class="kpi-label">旅の総コスト（燃料＋全諸経費${stats.isRentalBike ? '・レンタル込' : ''}）</div>
          <div class="trip-cost-total-val">${formatCurrency(Math.round(stats.tripTotalCost), currency)}</div>
        </div>
        <div class="trip-cost-top-right">
          ${stats.costPerKm != null ? `<span class="log-tag is-fuel-type">${formatCurrency(stats.costPerKm, currency, 1)}/km</span>` : ''}
          ${stats.hasMixedCurrencies ? `<span class="log-tag">他通貨換算済</span>` : ''}
        </div>
      </div>

      ${
        totalForRatio > 0
          ? `
        <div class="trip-cost-stack-wrap">
          <div class="trip-cost-stack-bar" role="img" aria-label="旅コストの内訳割合">
            ${stats.fuelGroupTotal > 0 ? `<span class="trip-stack-seg is-fuel" style="width:${Math.max(4, (stats.fuelGroupTotal / totalForRatio) * 100).toFixed(1)}%"></span>` : ''}
            ${stats.transportGroupTotal > 0 ? `<span class="trip-stack-seg is-transport" style="width:${Math.max(4, (stats.transportGroupTotal / totalForRatio) * 100).toFixed(1)}%"></span>` : ''}
            ${stats.stayGroupTotal > 0 ? `<span class="trip-stack-seg is-stay" style="width:${Math.max(4, (stats.stayGroupTotal / totalForRatio) * 100).toFixed(1)}%"></span>` : ''}
          </div>
          <div class="trip-cost-stack-legend">
            <span><i class="trip-legend-dot is-fuel"></i>燃料 ${fuelPct}%</span>
            <span><i class="trip-legend-dot is-transport"></i>移動・交通 ${transportPct}%</span>
            <span><i class="trip-legend-dot is-stay"></i>滞在・その他 ${stayPct}%</span>
          </div>
        </div>
      `
          : `<p class="trip-cost-empty-note">まだ費用が記録されていません。「記録・明細」タブからワンタップで記録できます。</p>`
      }
    </section>

    <div class="trip-cost-group-list">
      <!-- グループ1：燃料 -->
      <section class="card trip-cost-group-card ${isFuelGroupOpen ? 'is-open' : ''}">
        <button type="button" class="trip-cost-group-head" data-toggle-trip-summary-group="fuel" aria-expanded="${isFuelGroupOpen}">
          <div class="trip-cost-group-head-left">
            <span class="trip-cost-group-dot is-fuel"></span>
            <div>
              <div class="trip-cost-group-title">燃料</div>
              <div class="trip-cost-group-sub">
                ${
                  stats.hasFuelOverride
                    ? '手入力の合計金額を優先中'
                    : stats.tripFuelCount > 0
                      ? `給油 ${stats.tripFuelCount}回 / ${formatNumber(stats.tripFuelLiters, 1)} L`
                      : '期間中の給油ログを自動連携'
                }
              </div>
            </div>
          </div>
          <div class="trip-cost-group-head-right">
            <strong>${formatCurrency(Math.round(stats.fuelGroupTotal), currency)}</strong>
            <span class="trip-cost-group-chevron" aria-hidden="true">${isFuelGroupOpen ? '▾' : '▸'}</span>
          </div>
        </button>
        ${
          isFuelGroupOpen
            ? `
          <div class="trip-cost-group-body">
            <div class="trip-cost-subrow-actions">
              <button type="button" class="care-inline-edit" data-edit-trip-cost-total="fuel">
                ${stats.hasFuelOverride ? '手入力額を編集' : '合計額を手入力'}
              </button>
              ${
                bike
                  ? `
                <button type="button" class="care-inline-edit" data-action="link-trip-fuel">期間外連携</button>
                <button type="button" class="care-inline-edit" data-add-trip-fuel="${escapeHtml(bike.id)}" data-trip-fuel-date="${escapeHtml(stats.endDate)}">＋ 給油追加</button>
              `
                  : ''
              }
            </div>
            ${
              stats.hasFuelOverride
                ? `
              <div class="trip-hold-banner" style="margin-top:6px;">
                <span class="trip-hold-banner-text">⏸ ガソリン代は手入力（${formatCurrency(Math.round(stats.tripFuelCost), currency)}）を優先中</span>
                <div class="trip-hold-banner-actions">
                  <button type="button" class="trip-hold-restore-btn" data-clear-trip-cost-override="fuel">自動集計に戻す</button>
                </div>
              </div>
            `
                : ''
            }
            <div class="${stats.hasFuelOverride ? 'trip-linked-fuel-wrap is-on-hold' : 'trip-linked-fuel-wrap'}">
              ${linkedFuelRowsHtml}
            </div>
          </div>
        `
            : ''
        }
      </section>

      <!-- グループ2：移動・交通（高速・フェリー・駐車・レンタル） -->
      <section class="card trip-cost-group-card ${isTransportGroupOpen ? 'is-open' : ''}">
        <button type="button" class="trip-cost-group-head" data-toggle-trip-summary-group="transport" aria-expanded="${isTransportGroupOpen}">
          <div class="trip-cost-group-head-left">
            <span class="trip-cost-group-dot is-transport"></span>
            <div>
              <div class="trip-cost-group-title">移動・交通</div>
              <div class="trip-cost-group-sub">高速・フェリー・駐車${stats.isRentalBike ? '・レンタル' : ''}</div>
            </div>
          </div>
          <div class="trip-cost-group-head-right">
            <strong>${formatCurrency(Math.round(stats.transportGroupTotal), currency)}</strong>
            <span class="trip-cost-group-chevron" aria-hidden="true">${isTransportGroupOpen ? '▾' : '▸'}</span>
          </div>
        </button>
        ${
          isTransportGroupOpen
            ? `
          <div class="trip-cost-group-body">
            <div class="trip-cost-subrow">
              <span>🛣️ 高速・有料道路 ${stats.hasTollOverride ? '<small class="trip-inline-tag">手入力優先</small>' : ''}</span>
              <div class="trip-cost-subrow-right">
                <strong>${formatCurrency(Math.round(stats.tollCost), currency)}</strong>
                <button type="button" class="care-inline-edit" data-edit-trip-cost-total="toll">合計編集</button>
              </div>
            </div>
            <div class="trip-cost-subrow">
              <span>🅿️ 駐車場代 ${stats.hasParkingOverride ? '<small class="trip-inline-tag">手入力優先</small>' : ''}</span>
              <div class="trip-cost-subrow-right">
                <strong>${formatCurrency(Math.round(stats.parkingCost), currency)}</strong>
                <button type="button" class="care-inline-edit" data-edit-trip-cost-total="parking">合計編集</button>
              </div>
            </div>
            <div class="trip-cost-subrow">
              <span>⛴️ フェリー・航送</span>
              <div class="trip-cost-subrow-right">
                <strong>${formatCurrency(Math.round(stats.ferryCost), currency)}</strong>
                <button type="button" class="care-inline-edit" data-goto-trip-quick-cat="ferry">＋ 追加</button>
              </div>
            </div>
            ${
              stats.isRentalBike
                ? `
              <div class="trip-cost-subrow">
                <span>🔑 レンタル料金 ${stats.hasRentalOverride ? '<small class="trip-inline-tag">上書き中</small>' : ''}</span>
                <div class="trip-cost-subrow-right">
                  <strong>${formatCurrency(Math.round(stats.rentalFee), currency)}</strong>
                  <button type="button" class="care-inline-edit" data-edit-trip-cost-total="rental">編集</button>
                </div>
              </div>
            `
                : ''
            }
          </div>
        `
            : ''
        }
      </section>

      <!-- グループ3：滞在・その他（宿泊・食事・観光・その他） -->
      <section class="card trip-cost-group-card ${isStayGroupOpen ? 'is-open' : ''}">
        <button type="button" class="trip-cost-group-head" data-toggle-trip-summary-group="stay" aria-expanded="${isStayGroupOpen}">
          <div class="trip-cost-group-head-left">
            <span class="trip-cost-group-dot is-stay"></span>
            <div>
              <div class="trip-cost-group-title">滞在・その他</div>
              <div class="trip-cost-group-sub">宿泊・食事・観光・その他</div>
            </div>
          </div>
          <div class="trip-cost-group-head-right">
            <strong>${formatCurrency(Math.round(stats.stayGroupTotal), currency)}</strong>
            <span class="trip-cost-group-chevron" aria-hidden="true">${isStayGroupOpen ? '▾' : '▸'}</span>
          </div>
        </button>
        ${
          isStayGroupOpen
            ? `
          <div class="trip-cost-group-body">
            ${['lodging', 'food', 'sightseeing', 'other']
              .map((catId) => {
                const cat = TRIP_EXPENSE_CATEGORY_MAP[catId];
                const amt = stats.categoryTotals[catId] || 0;
                return `
                  <div class="trip-cost-subrow">
                    <span>${cat.icon} ${escapeHtml(cat.fullLabel)}</span>
                    <div class="trip-cost-subrow-right">
                      <strong>${formatCurrency(Math.round(amt), currency)}</strong>
                      <button type="button" class="care-inline-edit" data-goto-trip-quick-cat="${cat.id}">＋ 追加</button>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        `
            : ''
        }
      </section>
    </div>
  `;

  // ② 記録・明細ビュー：横スクロール1行カテゴリチップ＋カテゴリ連動ワンタッププリセット＋明細一覧
  const activeQuickCat = normalizeTripExpenseType(state.tripQuickCategory);
  const activeQuickCatMeta =
    TRIP_EXPENSE_CATEGORY_MAP[activeQuickCat] || TRIP_EXPENSE_CATEGORIES[0];
  const quickAmounts = getTripExpenseQuickAmounts(activeQuickCat, currency);

  const recordsSubViewHtml = (() => {
    const tollHeld = stats.hasTollOverride;
    const parkingHeld = stats.hasParkingOverride;
    const heldNames = [];
    if (tollHeld) heldNames.push('高速・有料');
    if (parkingHeld) heldNames.push('駐車場代');

    const holdBannerHtml =
      heldNames.length > 0
        ? `
      <div class="trip-hold-banner">
        <span class="trip-hold-banner-text">⏸ ${escapeHtml(heldNames.join('・'))}は合計手入力を優先中（下の該当明細は保留）</span>
        <div class="trip-hold-banner-actions">
          ${tollHeld ? `<button type="button" class="trip-hold-restore-btn" data-clear-trip-cost-override="toll">${parkingHeld ? '高速戻す' : '合算に戻す'}</button>` : ''}
          ${parkingHeld ? `<button type="button" class="trip-hold-restore-btn" data-clear-trip-cost-override="parking">${tollHeld ? '駐車戻す' : '合算に戻す'}</button>` : ''}
        </div>
      </div>
    `
        : '';

    const sortedExpenses = [...stats.expenses].reverse();
    const expenseRowsHtml = sortedExpenses
      .map((exp) => {
        const cat = TRIP_EXPENSE_CATEGORY_MAP[exp.expense_type] || TRIP_EXPENSE_CATEGORIES[0];
        const isRowHeld =
          (exp.expense_type === 'toll' && tollHeld) ||
          (exp.expense_type === 'parking' && parkingHeld);
        const dateLabel = exp.date ? exp.date.slice(5).replace('-', '/') : '';
        const payerName =
          hasSplitMembers && exp.paid_by
            ? splitMemberNameById.get(exp.paid_by) || splitMembers[0]?.name || ''
            : hasSplitMembers
              ? splitMembers[0]?.name || ''
              : '';
        const expAuthorHtml = !hasSplitMembers
          ? buildAuthorMetaHtml(exp.author_id, exp.author_name, trip.user_id)
          : '';
        const amountHtml = exp.isForeignCurrency
          ? `<div class="trip-exp-foreign-amt"><strong class="${isRowHeld ? 'is-held-amount' : ''}">${formatCurrency(Math.round(exp.convertedAmount), currency)}</strong><small>${formatCurrency(exp.amount, exp.effectiveCurrency)}</small></div>`
          : `<strong class="${isRowHeld ? 'is-held-amount' : ''}">${formatCurrency(Math.round(exp.amount), currency)}</strong>`;
        return `
          <div class="trip-expense-row is-clickable ${isRowHeld ? 'is-on-hold' : ''}" data-edit-trip-expense="${escapeHtml(exp.id)}">
            <div class="trip-expense-left-col">
              <div class="trip-expense-main">
                <span class="trip-expense-type-pill is-cat-${escapeHtml(cat.id)}">${cat.icon} ${escapeHtml(cat.label)}</span>
                <span class="trip-expense-label">${escapeHtml(exp.label || cat.fullLabel)}</span>
                ${isRowHeld ? '<span class="trip-expense-hold-pill">保留</span>' : ''}
              </div>
              <div class="trip-expense-submeta">
                ${dateLabel ? `<span class="trip-expense-date">${escapeHtml(dateLabel)}</span>` : ''}
                ${payerName ? `<span class="trip-expense-payer-badge">支払: ${escapeHtml(payerName)}</span>` : ''}
                ${expAuthorHtml ? expAuthorHtml : ''}
              </div>
            </div>
            <div class="trip-expense-right">
              ${amountHtml}
              <span class="trip-expense-edit-caret" aria-hidden="true">›</span>
            </div>
          </div>
        `;
      })
      .join('');

    let expenseBodyHtml = '';
    if (stats.expenses.length > 5) {
      const isExpanded = state.tripExpensesExpandedIds.has(trip.id);
      const itemsTotal = stats.expenses.reduce((sum, e) => sum + (e.convertedAmount ?? e.amount), 0);
      expenseBodyHtml = `
        <details class="trip-expenses-collapse" data-trip-expenses-collapse="${escapeHtml(trip.id)}" ${isExpanded ? 'open' : ''}>
          <summary class="trip-expenses-collapse-summary">
            <span class="trip-collapse-label">
              <span class="trip-collapse-caret" aria-hidden="true">▸</span>
              <span>すべての明細（全 ${stats.expenses.length} 件）</span>
            </span>
            <span class="trip-collapse-sum">計 ${formatCurrency(Math.round(itemsTotal), currency)}</span>
          </summary>
          <div class="trip-expense-list" style="margin-top:8px;">
            ${expenseRowsHtml}
          </div>
        </details>
      `;
    } else if (stats.expenses.length > 0) {
      expenseBodyHtml = `<div class="trip-expense-list">${expenseRowsHtml}</div>`;
    } else {
      expenseBodyHtml = `<p class="trip-expense-empty">上のカテゴリを選んで金額チップをタップするか、「＋ 詳細入力」から旅の費用を記録できます。</p>`;
    }

    return `
      <section class="card trip-quick-record-card">
        <div class="trip-cat-chip-strip" role="tablist" aria-label="費用カテゴリ">
          ${TRIP_EXPENSE_CATEGORIES.map(
            (cat) => `
              <button type="button" class="trip-cat-chip ${activeQuickCat === cat.id ? 'is-active' : ''}" data-select-trip-quick-cat="${cat.id}" role="tab" aria-selected="${activeQuickCat === cat.id}">
                <span>${cat.icon}</span>
                <span>${escapeHtml(cat.label)}</span>
              </button>
            `
          ).join('')}
        </div>

        <div class="trip-quick-amount-section">
          <div class="trip-quick-amount-label">ワンタップで「${escapeHtml(activeQuickCatMeta.label)}」を記録</div>
          <div class="trip-quick-amount-strip">
            ${quickAmounts
              .map(
                (amt) => `
                  <button type="button" class="trip-quick-amt-btn" data-quick-add-trip-expense="${activeQuickCat}" data-quick-amount="${amt}">
                    ＋${formatCurrency(amt, currency)}
                  </button>
                `
              )
              .join('')}
          </div>
        </div>

        <div class="trip-quick-record-footer">
          <button type="button" class="btn btn-primary btn-sm btn-grow" data-add-trip-expense="${activeQuickCat}">
            ＋ ${escapeHtml(activeQuickCatMeta.label)}を詳細入力
          </button>
          ${
            activeQuickCat === 'toll' || activeQuickCat === 'parking'
              ? `<button type="button" class="btn btn-outline btn-sm" data-edit-trip-cost-total="${activeQuickCat}">合計を上書き</button>`
              : ''
          }
        </div>
      </section>

      <section class="card trip-records-list-card">
        <div class="trip-expenses-head">
          <span class="trip-expenses-title">明細一覧 (${stats.expenses.length}件)</span>
          <span class="trip-records-hint">タップで編集・削除</span>
        </div>
        ${holdBannerHtml}
        ${expenseBodyHtml}
      </section>
    `;
  })();

  // ③ 割り勘ビュー（ワリカ風：ソロ旅保護＋メンバー管理＋給油トグル＋最小回数精算＋コピー）
  const splitSubViewHtml = (() => {
    const myProf = getProfileDisplay(state.user?.id, state.user?.email || '');
    const sharedCandidates = participants
      .map((p) => p.profile?.displayName || '')
      .filter((name) => name && !splitMembers.some((m) => m.name === name));

    if (settlement.isSolo) {
      return `
        <section class="card trip-split-solo-card">
          <div class="trip-split-solo-head">
            <h3 class="trip-split-solo-title">割り勘・精算</h3>
            <p class="trip-split-solo-desc">旅メンバーを名前だけで追加すると、最小回数の送金で済む精算リストを自動計算します。アプリ未登録の相手も追加できます。</p>
          </div>
          <form class="trip-split-add-form" data-trip-split-add-form>
            <input type="text" name="member_name" maxlength="24" placeholder="相手の名前を入力（例: たろう）" autocomplete="off" />
            <button type="submit" class="btn btn-primary btn-sm">＋ メンバーを追加</button>
          </form>
          ${
            sharedCandidates.length > 0
              ? `
            <div class="trip-split-suggest-row">
              <span class="trip-split-suggest-label">共有メンバーから追加:</span>
              ${sharedCandidates
                .map(
                  (name) =>
                    `<button type="button" class="quick-chip" data-quick-add-split-member="${escapeHtml(name)}">＋ ${escapeHtml(name)}</button>`
                )
                .join('')}
            </div>
          `
              : ''
          }
          ${
            splitMembers.length === 1
              ? `<p class="trip-split-solo-note">現在メンバー: ${escapeHtml(splitMembers[0].name)}（あと1人追加すると割り勘が有効になります）</p>`
              : `<p class="trip-split-solo-note">最初の相手を追加すると、「${escapeHtml(myProf.displayName || '自分')}」も自動でメンバーに含まれます。</p>`
          }
        </section>
      `;
    }

    const cfg = settlement.config;
    const transferRowsHtml =
      settlement.transfers.length === 0
        ? `<p class="trip-split-empty">精算が必要な貸し借りはありません（すべての収支が釣り合っています）。</p>`
        : settlement.transfers
            .map(
              (tr) => `
                <label class="trip-transfer-row ${tr.settled ? 'is-settled' : ''}">
                  <input type="checkbox" data-toggle-trip-settled="${escapeHtml(tr.key)}" ${tr.settled ? 'checked' : ''} />
                  <div class="trip-transfer-main">
                    <span class="trip-transfer-names">
                      <strong>${escapeHtml(tr.fromName)}</strong>
                      <span class="trip-transfer-arrow">→</span>
                      <strong>${escapeHtml(tr.toName)}</strong>
                    </span>
                    <span class="trip-transfer-status">${tr.settled ? '精算済み' : '未精算'}</span>
                  </div>
                  <strong class="trip-transfer-amt">${formatCurrency(tr.amount, currency)}</strong>
                </label>
              `
            )
            .join('');

    const balanceRowsHtml = settlement.balances
      .map((b) => {
        const netRounded = Math.round(b.net);
        const netSign = netRounded > 0 ? '+' : '';
        const netClass = netRounded > 0 ? 'is-plus' : netRounded < 0 ? 'is-minus' : '';
        return `
          <div class="trip-balance-row">
            <div class="trip-balance-name">${escapeHtml(b.name)}</div>
            <div class="trip-balance-nums">
              <span>支払 ${formatCurrency(Math.round(b.paid), currency)}</span>
              <span>負担 ${formatCurrency(Math.round(b.owed), currency)}</span>
              <strong class="trip-balance-net ${netClass}">${netSign}${formatCurrency(netRounded, currency)}</strong>
            </div>
          </div>
        `;
      })
      .join('');

    return `
      <section class="card trip-split-members-card">
        <div class="trip-expenses-head">
          <span class="trip-expenses-title">旅メンバー (${splitMembers.length}人)</span>
          <span class="trip-records-hint">1人あたり目安 ${formatCurrency(Math.round(settlement.perPersonAverage), currency)}</span>
        </div>
        <div class="trip-split-member-chips">
          ${splitMembers
            .map(
              (m) => `
                <span class="trip-split-member-pill">
                  <span>${escapeHtml(m.name)}</span>
                  <button type="button" class="trip-split-member-del" data-remove-split-member="${escapeHtml(m.id)}" aria-label="${escapeHtml(m.name)}を削除">×</button>
                </span>
              `
            )
            .join('')}
        </div>
        <form class="trip-split-add-form" data-trip-split-add-form>
          <input type="text" name="member_name" maxlength="24" placeholder="メンバーを追加（名前のみOK）" autocomplete="off" />
          <button type="submit" class="btn btn-outline btn-sm">＋ 追加</button>
        </form>
      </section>

      <section class="card trip-split-options-card">
        <div class="trip-split-toggle-row">
          <label class="trip-split-switch-label">
            <input type="checkbox" data-toggle-split-include="fuel" ${cfg.include_fuel ? 'checked' : ''} />
            <span>給油代を割り勘に含める（${formatCurrency(Math.round(stats.tripFuelCost), currency)}）</span>
          </label>
          ${
            cfg.include_fuel
              ? `
            <div class="trip-split-inline-payer">
              <span>支払:</span>
              <select data-select-split-payer="fuel">
                ${splitMembers
                  .map(
                    (m) =>
                      `<option value="${escapeHtml(m.id)}" ${m.id === cfg.fuel_paid_by ? 'selected' : ''}>${escapeHtml(m.name)}</option>`
                  )
                  .join('')}
              </select>
            </div>
          `
              : ''
          }
        </div>
        ${
          stats.isRentalBike && stats.rentalFee > 0
            ? `
          <div class="trip-split-toggle-row">
            <label class="trip-split-switch-label">
              <input type="checkbox" data-toggle-split-include="rental" ${cfg.include_rental ? 'checked' : ''} />
              <span>レンタル代を割り勘に含める（${formatCurrency(Math.round(stats.rentalFee), currency)}）</span>
            </label>
            ${
              cfg.include_rental
                ? `
              <div class="trip-split-inline-payer">
                <span>支払:</span>
                <select data-select-split-payer="rental">
                  ${splitMembers
                    .map(
                      (m) =>
                        `<option value="${escapeHtml(m.id)}" ${m.id === cfg.rental_paid_by ? 'selected' : ''}>${escapeHtml(m.name)}</option>`
                    )
                    .join('')}
                </select>
              </div>
            `
                : ''
            }
          </div>
        `
            : ''
        }
      </section>

      <section class="card trip-split-result-card">
        <div class="trip-expenses-head">
          <span class="trip-expenses-title">最小回数精算リスト</span>
          <span class="trip-records-hint">割り勘対象計 ${formatCurrency(Math.round(settlement.totalSplitAmount), currency)}</span>
        </div>
        <div class="trip-transfer-list">
          ${transferRowsHtml}
        </div>

        <details class="trip-balance-details">
          <summary>メンバー別の支払・負担内訳を見る</summary>
          <div class="trip-balance-list">
            ${balanceRowsHtml}
          </div>
        </details>

        <button type="button" class="btn btn-primary btn-block" data-copy-trip-settlement>
          精算結果をコピー
        </button>
      </section>
    `;
  })();

  const costTabHtml = `
    <div class="trip-cost-shell" style="${tripCostAccentAttr}" data-theme-finish="${escapeHtml(bikeThemeFinish)}">
      <div class="trip-cost-subseg" role="tablist" aria-label="総走行コストの表示切り替え">
        <button type="button" class="trip-cost-subseg-btn ${tripCostSubTab === 'summary' ? 'is-active' : ''}" data-trip-cost-subtab="summary" role="tab" aria-selected="${tripCostSubTab === 'summary'}">サマリー</button>
        <button type="button" class="trip-cost-subseg-btn ${tripCostSubTab === 'records' ? 'is-active' : ''}" data-trip-cost-subtab="records" role="tab" aria-selected="${tripCostSubTab === 'records'}">記録・明細${stats.expenses.length > 0 ? ` (${stats.expenses.length})` : ''}</button>
        <button type="button" class="trip-cost-subseg-btn ${tripCostSubTab === 'split' ? 'is-active' : ''}" data-trip-cost-subtab="split" role="tab" aria-selected="${tripCostSubTab === 'split'}">割り勘${hasSplitMembers ? ` (${splitMembers.length})` : ''}</button>
      </div>

      ${
        tripCostSubTab === 'summary'
          ? summarySubViewHtml
          : tripCostSubTab === 'records'
            ? recordsSubViewHtml
            : splitSubViewHtml
      }
    </div>
  `;

  const tripCoverMeta = stats.coverMeta || null;
  const tripCoverUrl = tripCoverMeta?.photo_path
    ? getKeyCachedPhotoUrl(tripCoverMeta.photo_path)
    : '';
  const tripCoverStyle = tripCoverMeta
    ? getImageCropStyle(tripCoverMeta.pos_x, tripCoverMeta.pos_y, tripCoverMeta.scale)
    : '';

  const tripHeroBodyHtml = `
      <div class="trip-hero-layout-row">
        <div class="trip-hero-left-col">
          <div class="trip-hero-vehicle-row">
            <span class="trip-hero-vehicle-pill">
              <span>${escapeHtml(bikeDisplayName)}</span>
            </span>
          </div>
          <h2 class="trip-detail-title">${escapeHtml(trip.title)}</h2>
          <div class="trip-hero-date-text">${escapeHtml(periodLabel)}</div>
        </div>
        <div class="trip-hero-odo-right">
          <span class="bike-hero-odo-label">総走行距離</span>
          <div class="trip-hero-dist-val">
            ${stats.tripDistance != null ? `${formatNumber(stats.tripDistance, 1)} <small>km</small>` : '<small>未設定</small>'}
          </div>
        </div>
      </div>

      ${
        hasValidRouteUrl
          ? `
        <a class="trip-route-link-btn" href="${escapeHtml(trip.route_url)}" target="_blank" rel="noopener noreferrer">
          <span>🗺️ ルートマップを開く</span>
          <span>↗</span>
        </a>
      `
          : ''
      }

      ${trip.memo ? `<p class="bike-hero-memo">${escapeHtml(trip.memo)}</p>` : ''}
  `;

  const tripAccentStyleAttr = buildTripAccentStyleAttr(bike);

  const tripHeroSectionHtml = tripCoverUrl
    ? `
    <section class="bike-hero-banner trip-detail-hero-banner" style="${tripAccentStyleAttr}">
      <img class="bike-hero-banner-img" src="${escapeHtml(tripCoverUrl)}" alt="${escapeHtml(trip.title)}" style="${tripCoverStyle}" />
      <div class="bike-hero-banner-scrim"></div>
      <div class="bike-hero-banner-content">
        ${tripHeroBodyHtml}
      </div>
      <div class="trip-hero-accent-bar" aria-hidden="true"></div>
    </section>
  `
    : `
    <section class="bike-hero-card trip-detail-hero" style="${tripAccentStyleAttr}">
      <div class="trip-hero-no-cover-top">
        <button type="button" class="trip-hero-add-cover-btn" data-edit-trip="${escapeHtml(trip.id)}">📷 カバー画像を設定</button>
      </div>
      ${tripHeroBodyHtml}
      <div class="trip-hero-accent-bar" aria-hidden="true"></div>
    </section>
  `;

  const mapTabHtml =
    activeTab === 'map' ? buildTripMapTabHtml(trip, bike, stats, albumPhotos) : '';

  const tripRouteCount = (splitTripSpotsAndExpenses(trip).routeMeta?.waypoints || []).length;

  return `
    <div class="fuel-all-header">
      <div class="fuel-all-header-left">
        <button type="button" class="fuel-back-btn" data-action="close-trip-detail">← 旅一覧へ</button>
        <div class="fuel-all-title-wrap">
          <h3 class="fuel-all-title">旅の記録詳細</h3>
          <div class="fuel-all-sub">${escapeHtml(periodLabel)}</div>
        </div>
      </div>
      <div class="trip-detail-header-actions">
        <button type="button" class="section-action" data-edit-trip="${escapeHtml(trip.id)}">編集</button>
      </div>
    </div>

    ${tripHeroSectionHtml}

    <div class="sub-tabs is-3col trip-detail-subtabs" style="${tripAccentStyleAttr}" role="tablist" aria-label="旅詳細の表示切り替え">
      <button type="button" class="sub-tab-btn ${activeTab === 'memories' ? 'is-active' : ''}" data-trip-detail-tab="memories" role="tab" aria-selected="${activeTab === 'memories'}">
        <span class="sub-tab-label"><span>思い出</span></span>
        <span class="tab-count">${stats.spots.length}</span>
      </button>
      <button type="button" class="sub-tab-btn ${activeTab === 'map' ? 'is-active' : ''}" data-trip-detail-tab="map" role="tab" aria-selected="${activeTab === 'map'}">
        <span class="sub-tab-label"><span>マップ</span></span>
        ${tripRouteCount > 0 ? `<span class="tab-count">${tripRouteCount}</span>` : ''}
      </button>
      <button type="button" class="sub-tab-btn ${activeTab === 'cost' ? 'is-active' : ''}" data-trip-detail-tab="cost" role="tab" aria-selected="${activeTab === 'cost'}">
        <span class="sub-tab-label"><span>コスト</span></span>
      </button>
    </div>

    ${
      activeTab === 'memories'
        ? memoriesTabHtml
        : activeTab === 'map'
          ? mapTabHtml
          : costTabHtml
    }
  `;
}

function getTripRouteData(trip, bike = null) {
  const parsed = splitTripSpotsAndExpenses(trip);
  return normalizeTripRouteData(parsed.routeMeta || {}, bike);
}

function buildTripMapTabHtml(trip, bike, stats, albumPhotos = []) {
  const routeData = getTripRouteData(trip, bike);
  const waypoints = routeData.waypoints || [];
  const hasRoadRoute = Boolean(routeData.route_geojson);
  const straightDistKm = computeStraightRouteDistanceKm(waypoints);
  const formatDurationLabel = (mins) => {
    const m = Math.round(Number(mins) || 0);
    if (m <= 0) return '';
    if (m < 60) return `約 ${m}分`;
    const h = Math.floor(m / 60);
    const rem = m % 60;
    return rem > 0 ? `約 ${h}時間${rem}分` : `約 ${h}時間`;
  };
  const displayDistLabel =
    hasRoadRoute && routeData.route_distance_km != null
      ? `${formatNumber(routeData.route_distance_km, 1)} km${routeData.route_duration_min ? ` ・ ${formatDurationLabel(routeData.route_duration_min)}` : ''}`
      : straightDistKm != null
        ? `約 ${formatNumber(straightDistKm, 1)} km（直線）`
        : '';
  const hasUncalculatedChanges = isTripRouteDirty(routeData);
  const activeRouteProfile = routeData.route_profile || 'motorcycle';
  const avoidHighways = Boolean(routeData.avoid_highways);
  const isComputingRoute = Boolean(state.tripMapComputingRoute);
  const isPlaying = Boolean(state.tripMapTracePlaying);
  const isPaused = Boolean(state.tripMapTracePaused);
  const isEditMode = !isPlaying && Boolean(state.tripMapEditMode);
  const isFullscreenOpen = Boolean(state.tripMapFullscreenOpen);
  const showMapNumbers = state.tripMapShowNumbers !== false;
  const markerMode = state.tripMapMarkerMode === 'pin' ? 'pin' : 'photo';
  const terrainEnabled = Boolean(state.tripMapTerrainEnabled);
  const followCamera = Boolean(state.tripMapFollowCamera);
  const activeTraceIconProfile = state.tripMapTraceIconOverride || activeRouteProfile;
  const tapMode = state.tripMapTapMode;
  const assignPhoto = state.tripMapAssignPhoto;
  const insertViaCtx = state.tripMapInsertViaContext;
  const canPlayTrace = waypoints.length >= 2;
  const currentStyleId = routeData.map_style || 'positron';
  const tripAccentStyleAttr = buildTripAccentStyleAttr(bike);

  // 未配置の写真（アルバムにあるが waypoints.photo_ids / photo_id のいずれにも未紐づけの写真）
  const placedPhotoIds = new Set(waypoints.flatMap((w) => getWaypointPhotoIds(w)));
  const unplacedPhotos = [];
  const seenPhotoPath = new Set();
  for (const entry of albumPhotos) {
    const pPath = entry.photoPath;
    if (!pPath || seenPhotoPath.has(pPath) || placedPhotoIds.has(pPath)) continue;
    seenPhotoPath.add(pPath);
    unplacedPhotos.push({
      photoId: pPath,
      url: entry.url,
      label: entry.spot?.place_name || '',
      takenAt: entry.spot?.created_at || '',
    });
  }

  const fullscreenTapBannerText =
    tapMode === 'assign-photo'
      ? `📍 地図または既存ピンをタップして「${escapeHtml(assignPhoto?.label || '写真')}」を配置`
      : tapMode === 'insert-via' && insertViaCtx
        ? `📍 「${escapeHtml(insertViaCtx.prevWp?.label || '前の地点')}」と「${escapeHtml(insertViaCtx.nextWp?.label || '次の地点')}」の間に差し込む位置をタップしてください`
        : tapMode === 'via'
          ? '📍 地図をタップして通過点を追加'
          : tapMode === 'spot'
            ? '📍 地図をタップしてスポットを追加'
            : '';

  const fullscreenTapBannerHtml =
    !isPlaying && fullscreenTapBannerText
      ? `
      <div class="trip-map-tap-banner" role="status">
        <span>${fullscreenTapBannerText}</span>
        <button type="button" class="trip-map-tap-cancel" data-trip-map-cancel-mode>キャンセル</button>
      </div>
    `
      : '';

  const stylePillsHtml = Object.values(OPENFREEMAP_STYLES)
    .map(
      (st) => `
        <button type="button" class="trip-map-style-btn ${currentStyleId === st.id ? 'is-active' : ''}" data-trip-map-style="${escapeHtml(st.id)}">
          ${escapeHtml(st.label)}
        </button>
      `
    )
    .join('');

  const unplacedSectionHtml =
    !isPlaying && unplacedPhotos.length > 0
      ? `
      <section class="card trip-map-unplaced-card">
        <div class="care-card-header">
          <h4 class="care-card-title">未配置の写真 (${unplacedPhotos.length}枚)</h4>
          <span class="field-hint">位置情報なし</span>
        </div>
        <p class="trip-map-hint">「配置」から既存スポットへの紐付け・地図タップ・GoogleマップURL指定を選べます。</p>
        <div class="trip-map-unplaced-strip">
          ${unplacedPhotos
            .map((ph, idx) => {
              const isPicking = tapMode === 'assign-photo' && assignPhoto?.photoId === ph.photoId;
              return `
                <div class="trip-map-unplaced-item ${isPicking ? 'is-active' : ''}">
                  <img src="${escapeHtml(ph.url)}" alt="${escapeHtml(ph.label || `写真 ${idx + 1}`)}" loading="lazy" />
                  <button type="button" class="trip-map-unplaced-btn" data-trip-map-open-photo-assign="${escapeHtml(ph.photoId)}" data-photo-label="${escapeHtml(ph.label || `写真 ${idx + 1}`)}" data-photo-taken="${escapeHtml(ph.takenAt)}" data-photo-url="${escapeHtml(ph.url)}">
                    ${isPicking ? '配置中' : '配置'}
                  </button>
                </div>
              `;
            })
            .join('')}
        </div>
      </section>
    `
      : '';

  let spotOrderCounter = 0;
  const waypointRowsHtml = waypoints
    .map((wp, idx) => {
      const isVia = wp.kind === 'via';
      if (!isVia) spotOrderCounter += 1;
      const numLabel = spotOrderCounter;
      const wpPhotoIds = !isVia ? getWaypointPhotoIds(wp) : [];
      const wpPhotos = wpPhotoIds
        .map((pid) => ({ id: pid, url: getResolvedThumbUrl(pid) }))
        .filter((p) => Boolean(p.url));
      const photoUrl = wpPhotos[0]?.url || '';
      const isEditing = state.tripMapEditingWaypointId === wp.id;
      const sourceLabel =
        wp.source === 'exif'
          ? '写真GPS'
          : wp.source === 'gmaps_dir' || wp.source === 'gmaps_place'
            ? 'Googleマップ'
            : '';

      const insertBetweenHtml =
        isEditMode && idx < waypoints.length - 1
          ? `
          <div class="trip-map-insert-row">
            <button type="button" class="trip-map-insert-via-btn" data-trip-map-insert-via="${idx + 1}">
              ＋ 通過点を差し込む
            </button>
          </div>
        `
          : '';

      if (isEditMode && isEditing) {
        return `
          <div class="trip-map-wp-card is-editing">
            <form class="form-stack" data-trip-map-wp-edit-form="${escapeHtml(wp.id)}">
              <div class="field-row">
                <div class="field" style="flex:1;">
                  <label>場所名 / ラベル</label>
                  <input type="text" name="label" maxlength="80" placeholder="${isVia ? '例: ターンパイク入口' : '例: 大観山スカイラウンジ'}" value="${escapeHtml(wp.label)}" />
                </div>
                <div class="field" style="width:110px;">
                  <label>種別</label>
                  <select name="kind">
                    <option value="spot" ${!isVia ? 'selected' : ''}>スポット</option>
                    <option value="via" ${isVia ? 'selected' : ''}>通過点</option>
                  </select>
                </div>
              </div>
              <div class="field">
                <label>メモ（任意）</label>
                <input type="text" name="memo" maxlength="300" placeholder="ひとことメモ" value="${escapeHtml(wp.memo)}" />
              </div>
              ${
                wpPhotos.length > 0
                  ? `
                <div class="field">
                  <label>紐付いている写真（${wpPhotos.length}枚）</label>
                  <div class="trip-map-wp-photos-edit">
                    ${wpPhotos
                      .map(
                        (ph, pIdx) => `
                      <div class="trip-map-wp-photo-edit-item">
                        <img src="${escapeHtml(ph.url)}" alt="紐付き写真 ${pIdx + 1}" />
                        <button type="button" class="trip-map-detach-photo-btn" data-trip-map-detach-photo="${escapeHtml(ph.id)}" data-wp-id="${escapeHtml(wp.id)}">未配置に戻す</button>
                      </div>
                    `
                      )
                      .join('')}
                  </div>
                  <span class="field-hint">※「未配置に戻す」を押しても「思い出」タブの元写真は削除されません。</span>
                </div>
              `
                  : ''
              }
              <div class="trip-map-wp-edit-dup-row">
                <button type="button" class="btn btn-outline btn-sm btn-block" data-trip-map-duplicate-wp="${escapeHtml(wp.id)}">
                  📋 ${isVia ? 'この通過点を複製' : 'このスポットを複製'}
                </button>
              </div>
              <div class="form-actions">
                <button type="button" class="btn btn-secondary btn-sm" data-trip-map-wp-cancel>キャンセル</button>
                <button type="submit" class="btn btn-primary btn-sm btn-grow">保存</button>
              </div>
            </form>
          </div>
          ${insertBetweenHtml}
        `;
      }

      const isFocused = !isEditMode && state.tripMapFocusedWaypointId === wp.id;
      return `
        <div class="trip-map-wp-card ${isVia ? 'is-via' : ''} ${isFocused ? 'is-focused' : ''}" data-trip-map-wp-card="${escapeHtml(wp.id)}" data-wp-index="${idx}">
          <button type="button" class="trip-map-wp-main" data-trip-map-focus-wp="${escapeHtml(wp.id)}" aria-pressed="${isFocused ? 'true' : 'false'}">
            ${
              photoUrl
                ? `<span class="trip-map-wp-thumb"><img src="${escapeHtml(photoUrl)}" alt="${escapeHtml(wp.label || 'スポット')}" loading="lazy" /></span>`
                : isVia
                  ? `<span class="trip-map-wp-dot" aria-hidden="true"></span>`
                  : `<span class="trip-map-wp-num">${numLabel}</span>`
            }
            <div class="trip-map-wp-body">
              <div class="trip-map-wp-title-row">
                <strong class="trip-map-wp-label">${escapeHtml(wp.label || (isVia ? '通過点' : `スポット ${numLabel}`))}</strong>
                ${wpPhotos.length > 0 ? `<span class="trip-map-wp-badge is-photos">📷 ${wpPhotos.length}枚</span>` : ''}
                ${isVia ? '<span class="trip-map-wp-badge">通過点</span>' : ''}
                ${sourceLabel ? `<span class="trip-map-wp-badge is-source">${escapeHtml(sourceLabel)}</span>` : ''}
              </div>
              ${wp.memo ? `<p class="trip-map-wp-memo">${escapeHtml(wp.memo)}</p>` : ''}
            </div>
          </button>
          ${
            isEditMode
              ? `
            <div class="trip-map-wp-actions">
              <button type="button" class="trip-map-icon-btn" data-trip-map-edit-wp="${escapeHtml(wp.id)}" aria-label="編集">✎</button>
              <button type="button" class="trip-map-icon-btn is-danger" data-trip-map-delete-wp="${escapeHtml(wp.id)}" aria-label="削除">✕</button>
              ${
                waypoints.length > 1
                  ? `<button type="button" class="trip-map-drag-handle" data-trip-map-drag-handle="${escapeHtml(wp.id)}" aria-label="ドラッグして順番を変更" title="ドラッグして並べ替え">≡</button>`
                  : ''
              }
            </div>
          `
              : ''
          }
        </div>
        ${insertBetweenHtml}
      `;
    })
    .join('');

  const routingSettingsPanelHtml =
    isEditMode && waypoints.length >= 2
      ? `
      <div class="trip-map-routing-panel">
        <div class="trip-map-routing-head">
          <span class="trip-map-routing-title">道路沿いルート設定</span>
          ${
            hasUncalculatedChanges
              ? '<span class="trip-map-dirty-badge">未計算の変更あり</span>'
              : '<span class="trip-map-synced-badge">✓ 道路沿い計算済</span>'
          }
        </div>
        <div class="trip-map-profile-group" role="group" aria-label="ルート計算プロファイル">
          ${[
            { id: 'motorcycle', label: 'バイク' },
            { id: 'motor_scooter', label: '原付・スクーター' },
            { id: 'auto', label: '車' },
          ]
            .map(
              (pf) =>
                `<button type="button" class="trip-map-profile-btn ${activeRouteProfile === pf.id ? 'is-active' : ''}" data-trip-map-profile="${pf.id}">${pf.label}</button>`
            )
            .join('')}
        </div>
        <div class="trip-map-routing-foot">
          <label class="trip-map-trace-opt">
            <input type="checkbox" id="trip-map-avoid-highways" ${avoidHighways ? 'checked' : ''} />
            <span>高速道路を避ける</span>
          </label>
          <button type="button" class="btn ${hasUncalculatedChanges ? 'btn-primary' : 'btn-secondary'} btn-xs" id="trip-map-recompute-btn" ${isComputingRoute ? 'disabled' : ''}>
            ${isComputingRoute ? '計算中...' : '🛣️ ルートを再計算'}
          </button>
        </div>
        ${
          hasRoadRoute && hasUncalculatedChanges
            ? `<p class="trip-map-line-note">※地図の線は前回の計算結果です。「ルートを再計算」で新しいルートへ更新できます。</p>`
            : !hasRoadRoute
              ? `<p class="trip-map-line-note">現在は地点を破線（直線）で結んでいます。「ルートを再計算」を押すと道路沿いルートへ変換して保存します。</p>`
              : ''
        }
      </div>
    `
      : '';

  const editModeToolbarHtml = isEditMode
    ? `
      <div class="trip-map-edit-toolbar">
        <div class="trip-map-edit-add-row">
          <button type="button" class="btn btn-secondary btn-sm ${tapMode === 'spot' ? 'is-mode-active' : ''}" data-trip-map-mode="spot">＋ スポット</button>
          <button type="button" class="btn btn-secondary btn-sm ${tapMode === 'via' ? 'is-mode-active' : ''}" data-trip-map-mode="via">＋ 通過点</button>
        </div>
        <button type="button" class="btn btn-outline btn-sm btn-block" data-trip-map-import-gmaps>
          🔗 GoogleマップURLを取込
        </button>
        ${routingSettingsPanelHtml}
      </div>
    `
    : '';

  const waypointsListSectionHtml = `
      <section class="card trip-map-list-card">
        <div class="care-card-header">
          <div class="trip-map-list-head-left">
            <h4 class="care-card-title">ルート地点一覧 (${waypoints.length}件)</h4>
            ${displayDistLabel ? `<span class="field-hint">${escapeHtml(displayDistLabel)}</span>` : ''}
          </div>
          <button type="button" class="btn ${isEditMode ? 'btn-primary' : 'btn-secondary'} btn-xs" data-trip-map-toggle-edit>
            ${isEditMode ? '完了' : '編集'}
          </button>
        </div>
        ${editModeToolbarHtml}
        ${
          waypoints.length === 0
            ? `<p class="care-empty-desc">${isEditMode ? '上の「＋ スポット」や「GoogleマップURLを取込」からルート地点を追加できます。' : 'まだピンがありません。右上の「編集」からスポットやGoogleマップURLを追加できます。'}</p>`
            : `<div class="trip-map-wp-list">${waypointRowsHtml}</div>`
        }
      </section>
    `;

  const fullscreenModalHtml = isFullscreenOpen
    ? `
      <div class="trip-map-fullscreen-modal ${isPlaying ? 'is-playing-trace' : ''}" role="dialog" aria-modal="true" aria-label="拡大マップ">
        ${
          !isPlaying
            ? `
          <div class="trip-map-fs-header">
            <div class="trip-map-style-group" role="group" aria-label="地図スタイル切替">
              ${stylePillsHtml}
            </div>
            <div class="trip-map-fs-header-actions">
              <button type="button" class="trip-map-fit-btn" data-trip-map-fs-fit ${waypoints.length === 0 ? 'disabled' : ''}>全体表示</button>
              <button type="button" class="trip-map-fs-close-btn" data-trip-map-close-fullscreen aria-label="閉じる">✕ 閉じる</button>
            </div>
          </div>
          <div class="trip-map-fs-controls-bar" role="toolbar" aria-label="拡大マップ表示オプション">
            <button type="button" class="trip-map-ctrl-chip ${markerMode === 'pin' ? 'is-active' : ''}" data-trip-map-toggle-marker-mode aria-pressed="${markerMode === 'pin' ? 'true' : 'false'}" title="写真サムネイルと赤ピン表示を切替">
              ${markerMode === 'pin' ? '📍 ピン' : '🖼️ 写真'}
            </button>
            <button type="button" class="trip-map-ctrl-chip ${showMapNumbers ? 'is-active' : ''}" data-trip-map-toggle-numbers aria-pressed="${showMapNumbers ? 'true' : 'false'}" title="ルート地点の番号表示を切替">
              ${showMapNumbers ? '番号 ON' : '番号 OFF'}
            </button>
            <button type="button" class="trip-map-ctrl-chip ${followCamera ? 'is-active' : ''}" data-trip-map-toggle-follow aria-pressed="${followCamera ? 'true' : 'false'}" title="ルート再生中の追従カメラを切替">
              ${followCamera ? '🎥 追従 ON' : '🎥 追従 OFF'}
            </button>
            <button type="button" class="trip-map-ctrl-chip ${terrainEnabled ? 'is-active' : ''}" data-trip-map-toggle-terrain aria-pressed="${terrainEnabled ? 'true' : 'false'}" title="3D立体地形を切替">
              ${terrainEnabled ? '⛰️ 3D ON' : '⛰️ 3D OFF'}
            </button>
          </div>
        `
            : ''
        }

        <div class="trip-map-fs-stage">
          <div id="trip-route-map-fullscreen-canvas" class="trip-map-canvas ${showMapNumbers ? '' : 'is-numbers-hidden'}" aria-label="拡大ルートマップ"></div>
          <div id="trip-map-fs-loading" class="trip-map-overlay-state">地図を読み込み中...</div>
          <div id="trip-map-fs-fallback" class="trip-map-overlay-state is-error" hidden>
            <div class="trip-map-fallback-msg" id="trip-map-fs-fallback-msg">地図を読み込めませんでした。</div>
            <button type="button" class="btn btn-secondary btn-xs" id="trip-map-fs-retry-btn">再読み込み</button>
          </div>
          ${fullscreenTapBannerHtml}
          <div id="trip-map-trace-popup" class="trip-map-trace-popup" hidden></div>
        </div>

        <div class="trip-map-fs-footer">
          ${
            isPlaying
              ? `
            <div class="trip-map-trace-bar">
              <div class="trip-map-trace-row">
                <div class="trip-map-trace-actions">
                  <button type="button" class="btn btn-primary btn-xs" id="trip-map-trace-pause-btn">${isPaused ? '▶ 再開' : '⏸ 一時停止'}</button>
                  <button type="button" class="btn btn-secondary btn-xs" id="trip-map-trace-restart-btn" title="最初から再生">⏮ 最初から</button>
                  <button type="button" class="trip-map-ctrl-chip is-compact ${followCamera ? 'is-active' : ''}" data-trip-map-toggle-follow aria-pressed="${followCamera ? 'true' : 'false'}" title="再生中の追従カメラを切替">
                    ${followCamera ? '🎥 追従 ON' : '🎥 追従 OFF'}
                  </button>
                </div>
                <button type="button" class="btn btn-secondary btn-xs" id="trip-map-trace-stop-btn">■ 終了</button>
              </div>
              <div class="trip-map-trace-progress-row">
                <span class="trip-map-trace-dist" id="trip-map-trace-dist-label">${formatTraceDistanceText(state.tripMapTraceTraveledKm, state.tripMapTraceTotalKm)}</span>
                <span class="trip-map-trace-pct" id="trip-map-trace-pct-label">${Math.round((state.tripMapTraceProgress || 0) * 100)}%</span>
              </div>
              <input type="range" id="trip-map-trace-seek" class="trip-map-trace-seek" min="0" max="1000" value="${Math.round((state.tripMapTraceProgress || 0) * 1000)}" aria-label="再生位置" />
              <div class="trip-map-trace-subrow">
                <div class="trip-map-speed-group" role="group" aria-label="再生速度">
                  ${[0.5, 1, 2]
                    .map(
                      (sp) =>
                        `<button type="button" class="trip-map-speed-btn ${state.tripMapTraceSpeed === sp ? 'is-active' : ''}" data-trip-map-speed="${sp}">${sp}x</button>`
                    )
                    .join('')}
                </div>
                <div class="trip-map-icon-group" role="group" aria-label="再生アイコン切替">
                  ${[
                    { id: 'motorcycle', icon: '🏍️', label: 'バイク' },
                    { id: 'motor_scooter', icon: '🛵', label: 'スクーター' },
                    { id: 'auto', icon: '🚗', label: '車' },
                  ]
                    .map(
                      (it) =>
                        `<button type="button" class="trip-map-icon-btn ${activeTraceIconProfile === it.id ? 'is-active' : ''}" data-trip-map-icon-profile="${it.id}" aria-pressed="${activeTraceIconProfile === it.id ? 'true' : 'false'}" title="表示アイコン: ${it.label}">${it.icon}</button>`
                    )
                    .join('')}
                </div>
                <label class="trip-map-trace-opt">
                  <input type="checkbox" id="trip-map-trace-pause-spots" ${state.tripMapTracePauseAtSpots ? 'checked' : ''} />
                  <span>スポット停止</span>
                </label>
              </div>
            </div>
          `
              : `
            <div class="trip-map-fs-play-row">
              <button type="button" class="btn btn-primary btn-sm btn-block" id="trip-map-fs-play-btn" ${canPlayTrace ? '' : 'disabled'}>▶ ルートを再生</button>
            </div>
          `
          }
        </div>
      </div>
    `
    : '';

  return `
    <div class="trip-map-shell" style="${tripAccentStyleAttr}">
      <section class="card trip-map-card">
        <div class="trip-map-topbar">
          <div class="trip-map-style-group" role="group" aria-label="地図スタイル切替">
            ${stylePillsHtml}
          </div>
          <button type="button" class="trip-map-expand-btn" data-trip-map-open-fullscreen>🗺️ 地図を拡大</button>
        </div>

        <div class="trip-map-stage is-inline-static">
          <div id="trip-route-map-canvas" class="trip-map-canvas is-static-pan-y ${showMapNumbers ? '' : 'is-numbers-hidden'}" aria-label="旅ルート全体マップ"></div>
          <div id="trip-map-loading" class="trip-map-overlay-state">地図を読み込み中...</div>
          <div id="trip-map-fallback" class="trip-map-overlay-state is-error" hidden>
            <div class="trip-map-fallback-msg" id="trip-map-fallback-msg">地図を読み込めませんでした。</div>
            <button type="button" class="btn btn-secondary btn-xs" id="trip-map-retry-btn">再読み込み</button>
          </div>
        </div>
      </section>

      ${unplacedSectionHtml}
      ${waypointsListSectionHtml}
      ${fullscreenModalHtml}
    </div>
  `;
}

async function saveTripRouteData(tripId, nextRouteData, { silentToast = '' } = {}) {
  const latestTrip = state.tripLogs.find((t) => t.id === tripId);
  if (!latestTrip) return null;
  const bike = state.bikes.find((b) => b.id === latestTrip.bike_id) || null;
  const normalized = normalizeTripRouteData(nextRouteData, bike);
  const combinedSpots = rebuildTripSpotsWithPatch(latestTrip, { routeMeta: normalized });
  const updated = await repo.updateTripRoute(tripId, normalized, combinedSpots);
  upsertById(state.tripLogs, updated);
  persistCurrentStateToIndexedDb();
  if (silentToast) {
    showToast(silentToast, 'success');
  }
  return updated;
}

/**
 * 旅ルートへのピン追加の単一入口（第1弾：EXIF・手動タップ・写真配置・通過点差し込み / 第2弾：GoogleマップURL展開もここから投入）
 */
async function addTripWaypoints(tripId, incomingWaypoints, options = {}) {
  const latestTrip = state.tripLogs.find((t) => t.id === tripId);
  if (!latestTrip) return null;
  const bike = state.bikes.find((b) => b.id === latestTrip.bike_id) || null;
  const currentRoute = getTripRouteData(latestTrip, bike);
  const nextRoute = addWaypointsToRoute(currentRoute, incomingWaypoints, {
    ...options,
    bike,
  });
  return saveTripRouteData(tripId, nextRoute, { silentToast: options.toastMessage || '' });
}

function updateTripTraceSpotPopupDom(wp) {
  const el = document.getElementById('trip-map-trace-popup');
  if (!el) return;
  if (!wp) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  el.textContent = '';
  const wpPhotoIds = getWaypointPhotoIds(wp);
  const photoUrl = wpPhotoIds[0] ? getResolvedThumbUrl(wpPhotoIds[0]) : '';
  if (photoUrl) {
    const img = document.createElement('img');
    img.src = photoUrl;
    img.alt = wp.label || 'スポット写真';
    img.className = 'trip-map-trace-popup-img';
    el.appendChild(img);
  }
  const textBox = document.createElement('div');
  textBox.className = 'trip-map-trace-popup-text';
  const titleEl = document.createElement('strong');
  titleEl.textContent = wp.label || '立ち寄りスポット';
  textBox.appendChild(titleEl);
  const subParts = [];
  if (wpPhotoIds.length > 1) subParts.push(`写真 ${wpPhotoIds.length}枚`);
  if (wp.taken_at) subParts.push(wp.taken_at.replace('T', ' ').slice(0, 16).replace(/-/g, '/'));
  if (subParts.length > 0) {
    const subEl = document.createElement('span');
    subEl.textContent = subParts.join(' ・ ');
    textBox.appendChild(subEl);
  }
  el.appendChild(textBox);
  el.hidden = false;
}

function openTripMapSpotPhotoLightbox(tripId, targetWp, startIdx = 0) {
  if (!targetWp) return;
  const latestTrip = state.tripLogs.find((t) => t.id === tripId);
  if (!latestTrip) return;
  const latestBike = state.bikes.find((b) => b.id === latestTrip.bike_id) || null;
  const latestWp =
    getTripRouteData(latestTrip, latestBike).waypoints.find((w) => w.id === targetWp.id) ||
    targetWp;
  const photoEntries = getWaypointPhotoIds(latestWp)
    .map((pid) => ({ id: pid, url: getResolvedPhotoUrl(pid) }))
    .filter((p) => Boolean(p.url));
  if (photoEntries.length === 0) return;
  const spotLabel = latestWp.label || 'スポット';
  lightbox.open(
    photoEntries.map((p) => p.url),
    Math.max(0, Math.min(startIdx, photoEntries.length - 1)),
    spotLabel,
    {
      getCaption: () => spotLabel,
      footerAction: {
        label: 'このスポットから紐付けを解除',
        danger: true,
        onClick: async (curIdx) => {
          const targetEntry = photoEntries[curIdx];
          if (!targetEntry) return;
          if (
            !window.confirm(
              'この写真をスポットから外して「未配置の写真」に戻しますか？（「思い出」タブの元写真は削除されません）'
            )
          ) {
            return;
          }
          const curTrip = state.tripLogs.find((t) => t.id === tripId);
          if (!curTrip) return;
          const curBike = state.bikes.find((b) => b.id === curTrip.bike_id) || null;
          const nextRoute = detachPhotoFromWaypoint(
            getTripRouteData(curTrip, curBike),
            latestWp.id,
            targetEntry.id,
            { bike: curBike }
          );
          await saveTripRouteData(tripId, nextRoute, {
            silentToast: '写真を未配置に戻しました（思い出の写真は残ります）',
          });
          photoEntries.splice(curIdx, 1);
          lightbox.removeAt(curIdx);
          render();
        },
      },
    }
  );
}

function syncTripMapFocusedCardUI(focusedWpId) {
  const id = focusedWpId || null;
  appRoot.querySelectorAll('[data-trip-map-wp-card]').forEach((card) => {
    const isFocused = Boolean(id && card.getAttribute('data-trip-map-wp-card') === id);
    card.classList.toggle('is-focused', isFocused);
    const mainBtn = card.querySelector('[data-trip-map-focus-wp]');
    if (mainBtn) {
      mainBtn.setAttribute('aria-pressed', isFocused ? 'true' : 'false');
    }
  });
}

async function mountActiveTripRouteMap(container) {
  const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
  if (!trip) return;
  const bike = state.bikes.find((b) => b.id === trip.bike_id) || null;
  const routeData = getTripRouteData(trip, bike);
  const themeColor = getVehicleSummaryChartColor(bike);
  const loadingEl = document.getElementById('trip-map-loading');
  const fallbackEl = document.getElementById('trip-map-fallback');
  const fallbackMsgEl = document.getElementById('trip-map-fallback-msg');

  if (loadingEl) loadingEl.hidden = false;
  if (fallbackEl) fallbackEl.hidden = true;

  // 通常（インライン）地図は常に全体表示＆操作無効（interactive: false）で縦スクロールを妨げない
  const res = await tripMapController.mount({
    container,
    tripId: trip.id,
    routeData,
    themeColor,
    vehicleType: bike?.vehicle_type === 'car' ? 'car' : 'motorcycle',
    resolvePhotoUrl: (photoId) => getResolvedThumbUrl(photoId),
    tapMode: null,
    interactive: false,
    markerDisplayMode: state.tripMapMarkerMode === 'pin' ? 'pin' : 'photo',
    terrainEnabled: false,
    callbacks: {
      onOpenPhoto: (targetWp, startIdx = 0) => openTripMapSpotPhotoLightbox(trip.id, targetWp, startIdx),
      onStyleWarning: (msg) => showToast(msg, 'warn'),
      onWaypointSelect: (wpId) => {
        if (state.tripMapEditMode) return;
        state.tripMapFocusedWaypointId = wpId || null;
        syncTripMapFocusedCardUI(state.tripMapFocusedWaypointId);
      },
      onPopupClose: () => {
        if (state.tripMapFocusedWaypointId !== null) {
          state.tripMapFocusedWaypointId = null;
          syncTripMapFocusedCardUI(null);
        }
        tripMapController.fitToRoute({ instant: false });
      },
    },
  });

  if (loadingEl) loadingEl.hidden = true;
  if (!res?.ok && res?.error !== 'cancelled') {
    if (fallbackMsgEl) {
      fallbackMsgEl.textContent =
        res?.error || '地図を読み込めませんでした（オフラインでも下の地点一覧は編集できます）。';
    }
    if (fallbackEl) fallbackEl.hidden = false;
  }
}

async function mountFullscreenTripRouteMap(container) {
  const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
  if (!trip) return;
  const bike = state.bikes.find((b) => b.id === trip.bike_id) || null;
  const routeData = getTripRouteData(trip, bike);
  const themeColor = getVehicleSummaryChartColor(bike);
  const loadingEl = document.getElementById('trip-map-fs-loading');
  const fallbackEl = document.getElementById('trip-map-fs-fallback');
  const fallbackMsgEl = document.getElementById('trip-map-fs-fallback-msg');

  if (loadingEl) loadingEl.hidden = false;
  if (fallbackEl) fallbackEl.hidden = true;

  const insertCtx = state.tripMapInsertViaContext;
  const focusPoints =
    state.tripMapTapMode === 'insert-via' && insertCtx?.prevWp && insertCtx?.nextWp
      ? [insertCtx.prevWp, insertCtx.nextWp]
      : null;

  const res = await tripMapModalController.mount({
    container,
    tripId: trip.id,
    routeData,
    themeColor,
    vehicleType: bike?.vehicle_type === 'car' ? 'car' : 'motorcycle',
    resolvePhotoUrl: (photoId) => getResolvedThumbUrl(photoId),
    tapMode: state.tripMapTapMode,
    interactive: true,
    focusPoints,
    markerDisplayMode: state.tripMapMarkerMode === 'pin' ? 'pin' : 'photo',
    terrainEnabled: Boolean(state.tripMapTerrainEnabled),
    vehicleIconProfile: state.tripMapTraceIconOverride || routeData.route_profile || null,
    callbacks: {
      onStyleWarning: (msg) => showToast(msg, 'warn'),
      onTerrainStateChange: (enabled, reason) => {
        state.tripMapTerrainEnabled = Boolean(enabled);
        syncTripMapTerrainButtonUi(state.tripMapTerrainEnabled);
        if (reason) showToast(reason, 'warn');
      },
      onFollowStateChange: (active) => {
        state.tripMapFollowCamera = Boolean(active);
        syncTripMapFollowButtonUi(state.tripMapFollowCamera);
      },
      onAssignPhotoToMarker: async (targetWp) => {
        if (state.tripMapTapMode !== 'assign-photo' || !state.tripMapAssignPhoto || !targetWp) return;
        const targetPhoto = state.tripMapAssignPhoto;
        state.tripMapTapMode = null;
        state.tripMapAssignPhoto = null;
        state.tripMapFullscreenOpen = false;
        const latestTrip = state.tripLogs.find((t) => t.id === trip.id);
        if (!latestTrip) return;
        const latestBike = state.bikes.find((b) => b.id === latestTrip.bike_id) || null;
        const nextRoute = attachPhotoToWaypoint(
          getTripRouteData(latestTrip, latestBike),
          targetWp.id,
          targetPhoto.photoId,
          { bike: latestBike }
        );
        await saveTripRouteData(trip.id, nextRoute, {
          silentToast: `「${targetWp.label || 'スポット'}」に写真を紐付けました`,
        });
        render();
      },
      onMapTap: async ({ lat, lng, mode }) => {
        if (mode === 'assign-photo' && state.tripMapAssignPhoto) {
          const targetPhoto = state.tripMapAssignPhoto;
          state.tripMapTapMode = null;
          state.tripMapAssignPhoto = null;
          state.tripMapFullscreenOpen = false;
          await addTripWaypoints(
            trip.id,
            [
              {
                lat,
                lng,
                label: targetPhoto.label || '写真スポット',
                kind: 'spot',
                photo_id: targetPhoto.photoId,
                taken_at: targetPhoto.takenAt || '',
                source: 'manual',
              },
            ],
            { toastMessage: '写真を地図へ配置しました' }
          );
          render();
          return;
        }
        if (mode === 'insert-via' && state.tripMapInsertViaContext) {
          const insertAt = state.tripMapInsertViaContext.insertAt;
          state.tripMapTapMode = null;
          state.tripMapInsertViaContext = null;
          state.tripMapFullscreenOpen = false;
          await addTripWaypoints(
            trip.id,
            [{ lat, lng, label: '通過点', kind: 'via', source: 'manual' }],
            { insertAt, toastMessage: '指定した位置に通過点を差し込みました' }
          );
          render();
          return;
        }
        const isVia = mode === 'via';
        state.tripMapTapMode = null;
        state.tripMapFullscreenOpen = false;
        await addTripWaypoints(
          trip.id,
          [
            {
              lat,
              lng,
              label: isVia ? '通過点' : '',
              kind: isVia ? 'via' : 'spot',
              source: 'manual',
            },
          ],
          { toastMessage: isVia ? '通過点を追加しました' : 'スポットを追加しました' }
        );
        render();
      },
      onOpenPhoto: (targetWp, startIdx = 0) => openTripMapSpotPhotoLightbox(trip.id, targetWp, startIdx),
      onPlaybackStateChange: ({ isPlaying, isPaused, progress, traveledKm = 0, totalKm = 0 }) => {
        state.tripMapTracePlaying = isPlaying;
        state.tripMapTracePaused = isPaused;
        state.tripMapTraceProgress = progress;
        state.tripMapTraceTraveledKm = traveledKm;
        state.tripMapTraceTotalKm = totalKm;
        const pauseBtn = document.getElementById('trip-map-trace-pause-btn');
        if (pauseBtn) {
          pauseBtn.textContent = isPaused ? '▶ 再開' : '⏸ 一時停止';
        }
        const seekEl = document.getElementById('trip-map-trace-seek');
        if (seekEl) {
          seekEl.value = String(Math.round((progress || 0) * 1000));
        }
        syncTripMapTraceDistanceUi(traveledKm, totalKm, progress);
      },
      onTraceProgress: (payload) => {
        const progress = typeof payload === 'number' ? payload : Number(payload?.progress) || 0;
        const traveledKm = typeof payload === 'object' ? Number(payload?.traveledKm) || 0 : 0;
        const totalKm = typeof payload === 'object' ? Number(payload?.totalKm) || 0 : 0;
        state.tripMapTraceProgress = progress;
        state.tripMapTraceTraveledKm = traveledKm;
        state.tripMapTraceTotalKm = totalKm;
        const seekEl = document.getElementById('trip-map-trace-seek');
        if (seekEl && document.activeElement !== seekEl) {
          seekEl.value = String(Math.round((progress || 0) * 1000));
        }
        syncTripMapTraceDistanceUi(traveledKm, totalKm, progress);
      },
      onSpotPopup: (wp) => {
        updateTripTraceSpotPopupDom(wp);
      },
    },
  });

  if (loadingEl) loadingEl.hidden = true;
  if (!res?.ok && res?.error !== 'cancelled') {
    if (fallbackMsgEl) {
      fallbackMsgEl.textContent =
        res?.error || '地図を読み込めませんでした（オフラインでも地点一覧は編集できます）。';
    }
    if (fallbackEl) fallbackEl.hidden = false;
    state.tripMapAutoStartTrace = false;
    return;
  }

  // 通常地図の「▶ ルートを再生」から開いた場合はマップ準備後に自動でトレース開始
  if (state.tripMapAutoStartTrace) {
    state.tripMapAutoStartTrace = false;
    const triggerTrace = () => {
      if (!state.tripMapFullscreenOpen) return;
      const started = tripMapModalController.startTrace({
        speed: state.tripMapTraceSpeed,
        pauseAtSpots: state.tripMapTracePauseAtSpots,
        followCamera: state.tripMapFollowCamera,
        iconProfile: state.tripMapTraceIconOverride || routeData.route_profile || null,
      });
      if (!started) {
        state.tripMapTracePlaying = false;
        showToast('再生するには 2 地点以上のピンが必要です', 'warn');
        render();
      }
    };
    if (tripMapModalController.styleLoaded) {
      triggerTrace();
    } else if (tripMapModalController.map) {
      tripMapModalController.map.once('load', triggerTrace);
    }
  }
}

function buildTripsViewHtml() {
  if (state.tripTableMissing) {
    return `
      <div class="empty-state">
        <div class="empty-state-icon">🗺️</div>
        <h3>旅ログテーブルの準備が必要です</h3>
        <p>Supabase の SQL Editor で <code>supabase/add_trip_logs.sql</code> を実行すると、「旅・お出かけ」のクラウド保存とリアルタイム同期が有効になります。</p>
        <button type="button" class="btn btn-primary" id="trip-retry-sync-btn">🔄 テーブル作成後に再読み込み</button>
      </div>
    `;
  }

  // 詳細画面表示中（自分の車両が0台でも招待された旅は見られる）
  if (state.activeTripId) {
    const activeTrip = state.tripLogs.find((t) => t.id === state.activeTripId);
    if (activeTrip) {
      return buildTripDetailViewHtml(activeTrip);
    }
    state.activeTripId = null;
  }

  const pendingInvites = getPendingTripInvitations();
  const visibleTrips = getVisibleTripsForList();

  const pendingInvitesHtml =
    pendingInvites.length > 0
      ? `
      <section class="card trip-invite-inbox-card" aria-label="届いた旅の招待">
        <div class="trip-invite-inbox-head">
          <span class="trip-invite-inbox-title">📩 旅の招待が届いています（${pendingInvites.length}件）</span>
        </div>
        <div class="trip-invite-inbox-list">
          ${pendingInvites
            .map(({ trip, bike, inviterProfile }) => {
              const period = formatTripPeriod(trip.start_date, trip.end_date || trip.start_date, null);
              return `
                <div class="trip-invite-inbox-item">
                  <div class="trip-invite-inbox-main">
                    <div class="trip-invite-sender-row">
                      ${buildUserAvatarHtml(inviterProfile, 'sm')}
                      <div class="trip-invite-sender-text">
                        <strong>${escapeHtml(inviterProfile.displayName)}</strong> さんから招待が届きました
                      </div>
                    </div>
                    <div class="trip-invite-trip-title">${escapeHtml(trip.title || '旅の記録')}</div>
                    <div class="trip-invite-trip-meta">
                      ${bike ? `<span>🏍️ ${escapeHtml(bike.name)}</span>` : ''}
                      ${period ? `<span>📅 ${escapeHtml(period)}</span>` : ''}
                    </div>
                  </div>
                  <div class="trip-invite-inbox-actions">
                    <button type="button" class="btn btn-primary btn-sm" data-respond-trip-invite="${escapeHtml(trip.id)}" data-invite-accept="1">参加する</button>
                    <button type="button" class="btn btn-secondary btn-sm" data-respond-trip-invite="${escapeHtml(trip.id)}" data-invite-accept="0">辞退</button>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      </section>
    `
      : '';

  const garageBikes = getGarageBikes();
  if (garageBikes.length === 0 && visibleTrips.length === 0) {
    return `
      ${pendingInvitesHtml}
      <div class="empty-state">
        <div class="empty-state-icon">🗺️</div>
        <h3>まずは車両を登録、または旅に参加しましょう</h3>
        <p>バイクや車を登録すると旅の記録と給油自動連携が利用できます。仲間から招待コードを受け取っている場合はそのまま参加できます。</p>
        <div class="trip-empty-actions">
          <button type="button" class="btn btn-primary" data-nav="bikes">車両管理へ移動</button>
          <button type="button" class="btn btn-secondary" data-action="join-shared-trip">招待コードで旅に参加</button>
        </div>
      </div>
    `;
  }

  // 一覧画面：所有車両は設定した並び順で表示し、レンタル車両はまとめて1つのアイコンに集約
  const ownedVehiclesOrdered = getVehiclesByOwnership('owned');
  const rentalVehiclesOrdered = getVehiclesByOwnership('rental');
  const rentalBikeIdSet = new Set(rentalVehiclesOrdered.map((b) => b.id));

  let filterBikeId = 'all';
  if (state.tripFilterBikeId === '__rental__' && rentalVehiclesOrdered.length > 0) {
    filterBikeId = '__rental__';
  } else if (
    state.tripFilterBikeId !== 'all' &&
    ownedVehiclesOrdered.some((b) => b.id === state.tripFilterBikeId)
  ) {
    filterBikeId = state.tripFilterBikeId;
  }

  const tripCountByBike = new Map();
  let rentalTripCount = 0;
  for (const t of visibleTrips) {
    tripCountByBike.set(t.bike_id, (tripCountByBike.get(t.bike_id) || 0) + 1);
    if (rentalBikeIdSet.has(t.bike_id)) {
      rentalTripCount += 1;
    }
  }

  const filterPillsHtml = [
    `<button type="button" class="bike-pill ${filterBikeId === 'all' ? 'is-active' : ''}" data-trip-filter="all"><span class="bike-pill-label">🗺️ すべて (${visibleTrips.length})</span></button>`,
    ...ownedVehiclesOrdered.map((b) => {
      const cnt = tripCountByBike.get(b.id) || 0;
      const isSelected = filterBikeId === b.id;
      const pillTheme = getBikePillThemeConfig(b);
      const isEntering = isSelected && state.justActivatedPillKey === `trips:${b.id}`;
      return `
        <button type="button" class="bike-pill is-vehicle-pill ${pillTheme.className} ${isSelected ? 'is-active' : ''} ${isEntering ? 'is-bar-entering' : ''}" data-trip-filter="${escapeHtml(b.id)}" style="${pillTheme.styleAttr}">
          <span class="bike-pill-inner">
            <span class="bike-pill-label">${escapeHtml(b.name)} (${cnt})</span>
            <span class="bike-pill-bar-track" aria-hidden="true"><span class="bike-pill-bar"></span></span>
          </span>
        </button>
      `;
    }),
    ...(rentalVehiclesOrdered.length > 0
      ? [
          `
        <button type="button" class="bike-pill ${filterBikeId === '__rental__' ? 'is-active' : ''}" data-trip-filter="__rental__">
          <span class="bike-pill-label">レンタル (${rentalTripCount})</span>
        </button>
      `,
        ]
      : []),
  ].join('');

  const filteredTrips = [...visibleTrips]
    .filter((t) => {
      if (filterBikeId === 'all') return true;
      if (filterBikeId === '__rental__') return rentalBikeIdSet.has(t.bike_id);
      return t.bike_id === filterBikeId;
    })
    .sort((a, b) => {
      const dCmp = String(b.start_date || '').localeCompare(String(a.start_date || ''));
      if (dCmp !== 0) return dCmp;
      return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
    });

  const tripCardsHtml =
    filteredTrips.length === 0
      ? `
        <div class="empty-state">
          <div class="empty-state-icon">🗺️</div>
          <h3>旅・お出かけの記録がまだありません</h3>
          <p>ツーリングやドライブの日程・走行距離・高速/駐車場代・写真を残して、仲間ともリアルタイムに共有できます。</p>
          <div class="trip-empty-actions">
            ${garageBikes.length > 0 ? `<button type="button" class="btn btn-primary" data-action="add-trip">＋ 最初の旅を記録</button>` : ''}
            <button type="button" class="btn btn-secondary" data-action="join-shared-trip">招待コードで旅に参加</button>
          </div>
        </div>
      `
      : filteredTrips
          .map((trip) => {
            const bike = state.bikes.find((b) => b.id === trip.bike_id) || null;
            const currency = bike?.currency || 'JPY';
            const bikeTheme = getThemeColorMeta(bike);
            const stats = calculateTripStats(trip, bike, state.fuelLogs, state.maintenanceLogs);
            const periodLabel = formatTripPeriod(stats.startDate, stats.endDate, stats.days);
            const allSpotPhotoPaths = stats.spots.flatMap((s) => getSpotPhotoPaths(s));
            const explicitCover = stats.coverMeta?.photo_path ? stats.coverMeta : null;
            const cardPhotoUrl = explicitCover
              ? getKeyCachedPhotoUrl(explicitCover.photo_path)
              : allSpotPhotoPaths.length > 0
                ? getKeyCachedPhotoUrl(allSpotPhotoPaths[0])
                : '';
            const cardCoverStyle = explicitCover
              ? getImageCropStyle(explicitCover.pos_x, explicitCover.pos_y, explicitCover.scale)
              : '';

            const tripCardStyleAttr = buildTripAccentStyleAttr(bike);

            return `
              <article class="card trip-list-card ${cardPhotoUrl ? 'has-cover' : 'no-cover'}" style="${tripCardStyleAttr}" data-open-trip="${escapeHtml(trip.id)}" role="button" tabindex="0">
                ${
                  cardPhotoUrl
                    ? `
                  <div class="trip-card-cover-wrap">
                    <img class="trip-card-cover-img" src="${escapeHtml(cardPhotoUrl)}" alt="${escapeHtml(trip.title)}" ${cardCoverStyle ? `style="${cardCoverStyle}"` : ''} loading="lazy" />
                    <div class="trip-card-cover-scrim"></div>
                    <div class="trip-card-cover-overlay">
                      <div class="trip-card-cover-top-row">
                        <span class="trip-vehicle-badge is-glass">
                          <span>${escapeHtml(bike ? bike.name : '車両未設定')}</span>
                        </span>
                        <span class="trip-card-cover-date">${escapeHtml(periodLabel)}</span>
                      </div>
                      <h3 class="trip-card-title is-on-cover">${escapeHtml(trip.title)}</h3>
                    </div>
                  </div>
                  <div class="trip-card-accent-bar" aria-hidden="true"></div>
                `
                    : `
                  <div class="trip-card-accent-bar" aria-hidden="true"></div>
                `
                }
                <div class="trip-card-body">
                  ${
                    !cardPhotoUrl
                      ? `
                  <div class="trip-card-meta-top">
                    <div class="trip-card-badges-left">
                      <span class="trip-vehicle-badge">
                        <span>${escapeHtml(bike ? bike.name : '車両未設定')}</span>
                      </span>
                    </div>
                    <span class="log-date">${escapeHtml(periodLabel)}</span>
                  </div>

                  <h3 class="trip-card-title">${escapeHtml(trip.title)}</h3>
                  `
                      : ''
                  }

                  <div class="trip-card-metrics is-2col">
                    <div>
                      <span>走行距離</span>
                      <strong>${stats.tripDistance != null ? `${formatNumber(stats.tripDistance, 1)} km` : '-'}</strong>
                    </div>
                    <div>
                      <span>旅の総費用</span>
                      <strong>${formatCurrency(Math.round(stats.tripTotalCost), currency)}</strong>
                    </div>
                  </div>

                  <div class="log-meta-strip">
                    <span>⛽ 給油 ${stats.tripFuelCount}回 (${formatNumber(stats.tripFuelLiters, 1)} L)</span>
                    ${stats.isRentalBike && stats.rentalFee > 0 ? `<span>🔑 レンタル ${formatCurrency(stats.rentalFee, currency)}</span>` : ''}
                    ${stats.tollCost > 0 ? `<span>🛣️ 高速 ${formatCurrency(stats.tollCost, currency)}</span>` : ''}
                    ${stats.parkingCost > 0 ? `<span>🅿️ 駐車 ${formatCurrency(stats.parkingCost, currency)}</span>` : ''}
                    ${!cardPhotoUrl ? `<span>📍 投稿 ${stats.spots.length}件</span>` : ''}
                  </div>

                  ${trip.memo ? `<p class="trip-card-memo">${escapeHtml(trip.memo)}</p>` : ''}
                </div>
              </article>
            `;
          })
          .join('');

  return `
    ${pendingInvitesHtml}

    <div class="bike-switcher-wrap" aria-label="車両で旅を絞り込み">
      ${filterPillsHtml}
    </div>

    <div class="section-header">
      <h3 class="section-title">旅・お出かけログ (${filteredTrips.length}件)</h3>
      <div class="trip-list-header-actions">
        <button type="button" class="care-mini-btn" data-action="join-shared-trip">コードで参加</button>
        ${garageBikes.length > 0 ? `<button type="button" class="section-action" data-action="add-trip">＋ 新しい旅</button>` : ''}
      </div>
    </div>

    <div class="log-list">${tripCardsHtml}</div>
  `;
}

// ============================================================================
// 3. 車両管理画面（所有車両 / レンタル・代車 2タブ ＋ 上:バイク / 下:車）
// ============================================================================
function buildManageVehicleCardHtml(bike) {
  const stats = calculateBikeStats(bike, state.fuelLogs, state.maintenanceLogs, state.tripLogs);
  const isSelected = bike.id === state.activeBikeId;
  const coverUrl = getBikeCoverUrl(bike);
  const oilInterval =
    Number(bike.oil_change_interval_km) || (bike.vehicle_type === 'car' ? 5000 : APP_CONFIG.OIL_CHANGE_INTERVAL_KM || 3000);
  const bikeSubHeader = [bike.manufacturer, bike.model_year_code]
    .filter((s) => Boolean((s || '').trim()))
    .join(' • ');
  const isRental = stats.isRental;
  const r = stats.rentalSummary;
  const ownedPeriodText = formatOwnershipPeriodDisplay(bike);
  const rentalPeriod =
    r.start_date || r.end_date
      ? `${(r.start_date || '').replace(/-/g, '/')} 〜 ${(r.end_date || '').replace(/-/g, '/')}`
      : '';

  const bikeTheme = resolveBikeTheme(bike);
  const manageCardStyleAttr = buildManageCardStyleAttr(bike);
  const isWishlist = bike.ownership_type === 'wishlist';

  return `
    <article class="card bike-manage-card ${coverUrl ? 'has-cover' : ''} ${!isWishlist && isSelected ? 'is-selected-card' : ''}" data-theme-finish="${escapeHtml(bikeTheme.finish)}" style="${manageCardStyleAttr}">
      ${
        coverUrl
          ? `
        <div class="bike-manage-cover-wrap">
          <img class="bike-manage-cover-img" src="${escapeHtml(coverUrl)}" alt="${escapeHtml(bike.name)}" style="${getCoverImageStyle(bike)}" loading="lazy" />
          <button type="button" class="bike-manage-cover-zoom" data-zoom-bike-cover="${escapeHtml(bike.id)}" aria-label="写真を拡大">拡大</button>
        </div>
      `
          : ''
      }
      <div class="bike-manage-accent-bar" aria-hidden="true"></div>
      <div class="bike-manage-body">
        <div class="bike-manage-head">
          <div>
            ${bikeSubHeader ? `<div class="card-maker-label">${escapeHtml(bikeSubHeader)}</div>` : ''}
            <h3 class="summary-bike-name bike-manage-name-row">
              <span>${escapeHtml(bike.name)}</span>
              ${!isWishlist && isSelected ? '<span class="bike-manage-selected-badge">選択中</span>' : ''}
            </h3>
            ${
              (!isWishlist && isBikeShared(bike)) || bike.displacement_cc || bike.default_fuel_type
                ? `
            <div class="log-meta-strip" style="margin-top:4px;">
              ${!isWishlist && isBikeShared(bike) ? '<span class="log-tag is-shared-tag">👥 共有中</span>' : ''}
              ${bike.displacement_cc ? `<span>${formatNumber(bike.displacement_cc)} cc</span>` : ''}
              ${bike.default_fuel_type ? `<span>⛽ ${escapeHtml(bike.default_fuel_type)}</span>` : ''}
            </div>
            `
                : ''
            }
          </div>
          <div class="bike-manage-actions">
            ${
              isWishlist
                ? `
              <button type="button" class="btn btn-secondary btn-sm" data-edit-bike="${escapeHtml(bike.id)}">編集</button>
              <button type="button" class="btn bike-manage-select-btn btn-sm" data-move-wishlist-to-owned="${escapeHtml(bike.id)}">所有車両へ移動</button>
            `
                : `
              <button type="button" class="btn btn-secondary btn-sm" data-share-bike="${escapeHtml(bike.id)}" aria-label="${escapeHtml(bike.name)}の共有設定">共有</button>
              <button type="button" class="btn btn-secondary btn-sm" data-edit-bike="${escapeHtml(bike.id)}">編集</button>
              <button type="button" class="btn bike-manage-select-btn btn-sm ${isSelected ? 'is-selected' : ''}" data-open-bike="${escapeHtml(bike.id)}" aria-pressed="${isSelected ? 'true' : 'false'}">
                選択
              </button>
            `
            }
          </div>
        </div>
        ${
          isWishlist
            ? ''
            : isRental
              ? `
          <div class="log-meta-strip">
            ${rentalPeriod ? `<span>📅 ${escapeHtml(rentalPeriod)}${r.days ? ` (${r.days}日間)` : ''}</span>` : ''}
            <span>走行: <strong>${formatNumber(r.distance, 1)} km</strong></span>
            ${r.shop_name ? `<span>📍 ${escapeHtml(r.shop_name)}</span>` : ''}
          </div>
        `
              : `
          <div class="log-meta-strip">
            <span>現在ODO: <strong>${formatNumber(stats.latestOdometer, 1)} km</strong></span>
            ${ownedPeriodText ? `<span>📅 ${escapeHtml(ownedPeriodText)}</span>` : ''}
            <span>オイル目安: <strong>${formatNumber(oilInterval)} km</strong></span>
            <span>給油 ${stats.fuelLogsDesc.length}件・整備 ${stats.maintLogsDesc.length}件</span>
          </div>
        `
        }
        ${bike.memo ? `<p class="log-memo" style="color:#475569;">${escapeHtml(bike.memo)}</p>` : ''}
      </div>
    </article>
  `;
}

function buildBikesManageViewHtml() {
  const garageBikes = getGarageBikes();
  const selectableBikes = garageBikes.filter((b) => b.ownership_type !== 'wishlist');
  const activeBike =
    selectableBikes.find((b) => b.id === state.activeBikeId) || selectableBikes[0] || null;
  const activeCoverUrl = activeBike ? getBikeCoverUrl(activeBike) : '';
  const activeStats = activeBike
    ? calculateBikeStats(activeBike, state.fuelLogs, state.maintenanceLogs, state.tripLogs)
    : null;

  const ownedGroups = getVehicleGroupsByOwnership('owned');
  const rentalGroups = getVehicleGroupsByOwnership('rental');
  const wishlistGroups = getVehicleGroupsByOwnership('wishlist');
  const ownedList = ownedGroups.ordered;
  const rentalList = rentalGroups.ordered;
  const wishlistList = wishlistGroups.ordered;
  const activeTab =
    state.bikesManageTab === 'rental' || state.bikesManageTab === 'wishlist'
      ? state.bikesManageTab
      : 'owned';
  const activeGroups =
    activeTab === 'rental'
      ? rentalGroups
      : activeTab === 'wishlist'
        ? wishlistGroups
        : ownedGroups;

  const motoList = activeGroups.motos;
  const carList = activeGroups.cars;
  const groupOrder = activeGroups.groupOrder;

  const activeBannerHtml =
    activeBike && activeCoverUrl
      ? `
      <section class="bike-hero-banner is-compact" aria-label="選択中の車両カバー">
        <img class="bike-hero-banner-img" src="${escapeHtml(activeCoverUrl)}" alt="${escapeHtml(activeBike.name)}" style="${getCoverImageStyle(activeBike)}" />
        <div class="bike-hero-banner-scrim"></div>
        <div class="bike-hero-banner-actions">
          <button type="button" class="hero-action-chip" data-zoom-bike-cover="${escapeHtml(activeBike.id)}">🔍 拡大</button>
          <button type="button" class="hero-action-chip" data-edit-bike="${escapeHtml(activeBike.id)}">📷 調整・編集</button>
        </div>
        <div class="bike-hero-banner-content">
          <div class="bike-hero-top">
            <h2 class="bike-hero-name">${escapeHtml(activeBike.name)}</h2>
            <div class="bike-hero-odo">
              <div class="bike-hero-odo-val">${formatNumber(activeStats.isRental ? activeStats.rentalSummary.distance : activeStats.latestOdometer, 1)} <small>km</small></div>
            </div>
          </div>
        </div>
      </section>
    `
      : '';

  const emptyMotoMsg =
    activeTab === 'rental'
      ? 'レンタル / 代車のバイクはまだありません'
      : activeTab === 'wishlist'
        ? '気になっているバイクはまだありません'
        : '登録済みのバイクはまだありません';
  const emptyCarMsg =
    activeTab === 'rental'
      ? 'レンタル / 代車の車はまだありません'
      : activeTab === 'wishlist'
        ? '気になっている車はまだありません'
        : '登録済みの車はまだありません';

  const motoSectionHtml = `
    <section class="vehicle-group-section">
      <div class="section-header">
        <h3 class="section-title">🏍️ バイク (${motoList.length}台)</h3>
        <button type="button" class="btn btn-primary btn-sm" data-add-vehicle="bike">＋ バイクを登録</button>
      </div>
      ${
        motoList.length > 0
          ? `<div class="log-list">${motoList.map(buildManageVehicleCardHtml).join('')}</div>`
          : `<div class="vehicle-group-empty">${emptyMotoMsg}</div>`
      }
    </section>
  `;

  const carSectionHtml = `
    <section class="vehicle-group-section">
      <div class="section-header">
        <h3 class="section-title">🚗 車 (${carList.length}台)</h3>
        <button type="button" class="btn btn-primary btn-sm" data-add-vehicle="car">＋ 車を登録</button>
      </div>
      ${
        carList.length > 0
          ? `<div class="log-list">${carList.map(buildManageVehicleCardHtml).join('')}</div>`
          : `<div class="vehicle-group-empty">${emptyCarMsg}</div>`
      }
    </section>
  `;

  const activeTabLabel =
    activeTab === 'rental' ? 'レンタル / 代車' : activeTab === 'wishlist' ? '気になる車両' : '所有車両';

  return `
    ${activeBannerHtml}
    <div class="section-header">
      <h3 class="section-title">登録済み車両 (${garageBikes.length}台)</h3>
      <button type="button" class="manage-sort-btn" data-action="join-shared-bike">
        <span>👥 招待コードで追加</span>
      </button>
    </div>
    <div class="sub-tabs is-3col" role="tablist" aria-label="所有区分の切り替え">
      <button type="button" class="sub-tab-btn ${activeTab === 'owned' ? 'is-active' : ''}" data-manage-tab="owned" role="tab" aria-selected="${activeTab === 'owned'}">
        <span>所有車両</span>
        <span class="tab-count">${ownedList.length}</span>
      </button>
      <button type="button" class="sub-tab-btn ${activeTab === 'rental' ? 'is-active' : ''}" data-manage-tab="rental" role="tab" aria-selected="${activeTab === 'rental'}">
        <span>レンタル</span>
        <span class="tab-count">${rentalList.length}</span>
      </button>
      <button type="button" class="sub-tab-btn ${activeTab === 'wishlist' ? 'is-active' : ''}" data-manage-tab="wishlist" role="tab" aria-selected="${activeTab === 'wishlist'}">
        <span>気になる</span>
        <span class="tab-count">${wishlistList.length}</span>
      </button>
    </div>
    <div class="manage-sort-bar">
      <span class="manage-sort-status">
        ${activeTabLabel}の表示順：<strong>${groupOrder === 'car_first' ? '車先頭' : 'バイク先頭'}</strong>
      </span>
      <button type="button" class="manage-sort-btn" data-action="sort-vehicles">
        <span>⇅ 並び替え</span>
      </button>
    </div>
    ${groupOrder === 'car_first' ? `${carSectionHtml}${motoSectionHtml}` : `${motoSectionHtml}${carSectionHtml}`}
  `;
}

function formatCrossRateDisplay(rate) {
  const num = Number(rate);
  if (!Number.isFinite(num) || num <= 0) return '-';
  return num < 1 ? num.toFixed(4) : num.toFixed(2);
}

function getEffectiveRateEditPair(homeCurrencies = ['JPY']) {
  const defaultTo = homeCurrencies[0] || 'JPY';
  const toCurr =
    state.rateEditToCurrency && CURRENCY_ORDER.includes(state.rateEditToCurrency)
      ? state.rateEditToCurrency
      : defaultTo;
  let fromCurr =
    state.rateEditFromCurrency && CURRENCY_ORDER.includes(state.rateEditFromCurrency)
      ? state.rateEditFromCurrency
      : toCurr === 'JPY'
        ? 'NTD'
        : 'JPY';
  if (fromCurr === toCurr) {
    fromCurr = CURRENCY_ORDER.find((c) => c !== toCurr) || 'USD';
  }
  return { fromCurr, toCurr };
}

// ============================================================================
// 4. 設定画面（生活拠点通貨・汎用為替レート設定[デフォルト折りたたみ]・同期管理）
// ============================================================================
function buildFriendMiniAvatarHtml(user) {
  const displayName = user?.display_name || (user?.username ? `@${user.username}` : 'ユーザー');
  const avatarUrl = user?.avatar_url ? getKeyCachedPhotoUrl(user.avatar_url) : '';
  const profRow = user?.id
    ? (state.profiles || []).find((p) => String(p.id) === String(user.id))
    : null;
  const imgStyle = profRow
    ? getAvatarImageStyle(profRow.avatar_pos_x, profRow.avatar_pos_y, profRow.avatar_scale)
    : '';
  const initial = (displayName.slice(0, 1) || '?').toUpperCase();
  if (avatarUrl) {
    return `<span class="user-avatar is-sm"><img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(displayName)}"${imgStyle ? ` style="${imgStyle}"` : ''} /></span>`;
  }
  return `<span class="user-avatar is-sm is-placeholder" aria-hidden="true">${escapeHtml(initial)}</span>`;
}

function buildFriendsViewHtml() {
  const ov = state.friendsOverview || {};
  const missingMigration = Boolean(ov.missingMigration);
  const myUsername = ov.my_username || null;
  const friends = Array.isArray(ov.friends) ? ov.friends : [];
  const incomingRequests = Array.isArray(ov.incoming_requests) ? ov.incoming_requests : [];
  const outgoingRequests = Array.isArray(ov.outgoing_requests) ? ov.outgoing_requests : [];
  const incomingInvites = Array.isArray(ov.incoming_invites) ? ov.incoming_invites : [];
  const outgoingInvites = Array.isArray(ov.outgoing_invites) ? ov.outgoing_invites : [];

  const chk = state.friendUsernameCheck || { state: 'idle', available: false, reason: '', normalized: '' };
  let chkCls = '';
  let chkText = '';
  if (state.friendUsernameEditing) {
    if (chk.state === 'checking') {
      chkCls = 'is-checking';
      chkText = '空き状況を確認中...';
    } else if (chk.state === 'done') {
      if (chk.available) {
        chkCls = 'is-ok';
        chkText = chk.reason === 'CURRENT_OWN' ? '✓ 現在のユーザーIDです' : `✓ @${chk.normalized} は使用できます`;
      } else if (chk.reason === 'USERNAME_TAKEN') {
        chkCls = 'is-ng';
        chkText = '✕ すでに使われています';
      } else if (chk.reason === 'RESERVED') {
        chkCls = 'is-ng';
        chkText = '✕ 予約語のため使用できません';
      } else if (chk.reason === 'INVALID_LENGTH' || chk.reason === 'INVALID_FORMAT') {
        chkCls = 'is-ng';
        chkText = '✕ 3〜20文字の半角英数字・_・.（先頭/末尾の.と連続..は不可）';
      } else if (chk.reason === 'MIGRATION_MISSING') {
        chkCls = 'is-ng';
        chkText = '✕ DB マイグレーション未適用です';
      }
    }
  }
  const canSaveUsername =
    !missingMigration &&
    !state.friendUsernameSaving &&
    chk.state === 'done' &&
    Boolean(chk.available);

  const migrationBannerHtml = missingMigration
    ? `
      <div class="auth-notice" style="margin:0;">
        <strong>フレンド機能の DB マイグレーションが未適用です</strong>
        <span>Supabase の SQL Editor で <code>supabase/migrations/20261220010000_friends_username_and_invites.sql</code> を実行すると、ユーザーID設定・フレンド申請・直接招待が有効になります。</span>
      </div>
    `
    : '';

  const myUsernameCardHtml = `
    <section class="card settings-group" id="friends-my-id-card">
      <div class="friends-card-head">
        <div>
          <h3 class="settings-title">自分のユーザーID</h3>
          <p class="settings-desc">3〜20文字の半角英数字・_・.（先頭/末尾の.と連続..は不可）</p>
        </div>
        ${
          !state.friendUsernameEditing
            ? `<button type="button" class="btn btn-secondary btn-xs" id="friend-open-username-edit-btn" ${missingMigration ? 'disabled' : ''}>${myUsername ? '変更' : '設定'}</button>`
            : ''
        }
      </div>

      ${
        state.friendUsernameEditing
          ? `
        <form id="friend-username-form" class="form-stack">
          <div class="field">
            <label for="friend-username-input">ユーザーID（先頭 @ 不要）</label>
            <input id="friend-username-input" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="24"
              placeholder="例: yuuki_r15" value="${escapeHtml(state.friendUsernameDraft)}" />
            <div class="friend-id-status ${chkCls}" id="friend-username-status">${escapeHtml(chkText)}</div>
            ${state.friendUsernameError ? `<div class="form-error" style="margin-top:4px;">${escapeHtml(state.friendUsernameError)}</div>` : ''}
            <span class="field-hint">変更すると以前のIDは他の人が使えるようになります（フレンドや共有はそのまま残ります）。</span>
          </div>
          <div class="form-actions">
            <button type="button" class="btn btn-secondary btn-sm" id="friend-cancel-username-edit-btn" ${state.friendUsernameSaving ? 'disabled' : ''}>キャンセル</button>
            <button type="submit" class="btn btn-primary btn-sm btn-grow" id="friend-save-username-btn" ${canSaveUsername ? '' : 'disabled'}>
              ${state.friendUsernameSaving ? '保存中...' : '保存する'}
            </button>
          </div>
        </form>
      `
          : myUsername
            ? `
        <div class="friend-id-display-box">
          <div class="friend-id-value" id="friend-my-username-text">@${escapeHtml(myUsername)}</div>
          <div class="friend-id-copy-actions">
            <button type="button" class="btn btn-secondary btn-xs" id="friend-copy-id-btn">IDをコピー</button>
            <button type="button" class="btn btn-outline btn-xs" id="friend-copy-link-btn">招待リンクをコピー</button>
          </div>
        </div>
      `
            : `
        <div class="friend-id-unset-hint">
          まだユーザーIDが未設定です。設定すると相手からIDで検索してもらえるようになります（未設定のままでも共有済みフレンドとの機能は使えます）。
        </div>
      `
      }
    </section>
  `;

  const searchResult = state.friendSearchResult;
  const searchResultHtml = searchResult?.found && searchResult?.user
    ? (() => {
        const u = searchResult.user;
        const name = u.display_name || (u.username ? `@${u.username}` : 'ユーザー');
        const rel = searchResult.relation_status || 'none';
        const actionHtml =
          rel === 'accepted'
            ? '<span class="trip-direct-status is-accepted">フレンド済み</span>'
            : rel === 'pending_outgoing'
              ? '<span class="trip-direct-status is-pending">申請中</span>'
              : rel === 'pending_incoming'
                ? '<span class="trip-direct-status is-pending">受信申請あり</span>'
                : `<button type="button" class="btn btn-primary btn-sm" id="friend-send-req-btn" data-target-username="${escapeHtml(u.username || '')}">申請を送る</button>`;
        return `
          <div class="friend-search-preview">
            <div class="share-member-identity">
              ${buildFriendMiniAvatarHtml(u)}
              <div class="share-member-info">
                <span class="share-member-name">${escapeHtml(name)}</span>
                <span class="share-member-meta">@${escapeHtml(u.username || '')}</span>
              </div>
            </div>
            ${actionHtml}
          </div>
        `;
      })()
    : '';

  const searchCardHtml = `
    <section class="card settings-group" id="friends-search-card">
      <div>
        <h3 class="settings-title">ユーザーIDでフレンド追加</h3>
        <p class="settings-desc">相手のユーザーIDを完全一致で検索して申請を送れます（@や大文字は自動調整）。</p>
      </div>
      <form id="friend-search-form" class="friend-search-row">
        <input id="friend-search-input" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="24"
          placeholder="例: kenji_r1" value="${escapeHtml(state.friendSearchQuery)}" ${missingMigration ? 'disabled' : ''} />
        <button type="submit" class="btn btn-primary btn-sm" id="friend-search-submit-btn" ${missingMigration || state.friendSearchBusy ? 'disabled' : ''}>
          ${state.friendSearchBusy ? '検索中' : '検索'}
        </button>
      </form>
      ${state.friendSearchError ? `<div class="form-error">${escapeHtml(state.friendSearchError)}</div>` : ''}
      ${searchResultHtml}
    </section>
  `;

  const incomingRequestsHtml =
    incomingRequests.length > 0
      ? `
      <section class="card settings-group" id="friends-incoming-requests-card">
        <div class="friends-card-head">
          <h3 class="settings-title">受信中のフレンド申請 <span class="friends-count-pill is-alert">${incomingRequests.length}</span></h3>
        </div>
        <div class="friends-list">
          ${incomingRequests
            .map((req) => {
              const u = req.user || {};
              const name = u.display_name || (u.username ? `@${u.username}` : 'ユーザー');
              const sub = u.username ? `@${u.username}` : 'ID未設定';
              return `
                <div class="friend-row">
                  <div class="share-member-identity">
                    ${buildFriendMiniAvatarHtml(u)}
                    <div class="share-member-info">
                      <span class="share-member-name">${escapeHtml(name)}</span>
                      <span class="share-member-meta">${escapeHtml(sub)}</span>
                    </div>
                  </div>
                  <div class="friend-row-actions">
                    <button type="button" class="btn btn-primary btn-xs" data-respond-friend-req="${escapeHtml(req.friendship_id)}" data-action="accept">承認</button>
                    <button type="button" class="btn btn-secondary btn-xs" data-respond-friend-req="${escapeHtml(req.friendship_id)}" data-action="decline">拒否</button>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      </section>
    `
      : '';

  const incomingInvitesHtml =
    incomingInvites.length > 0
      ? `
      <section class="card settings-group" id="friends-incoming-invites-card">
        <div class="friends-card-head">
          <h3 class="settings-title">届いている共有招待 <span class="friends-count-pill is-alert">${incomingInvites.length}</span></h3>
        </div>
        <div class="friends-list">
          ${incomingInvites
            .map((inv) => {
              const inviter = inv.inviter || {};
              const inviterName = inviter.display_name || (inviter.username ? `@${inviter.username}` : 'フレンド');
              const kindBadge = inv.kind === 'bike' ? '車両共有' : '旅の共有';
              const roleLabel = inv.role === 'editor' ? '編集可' : inv.role || '編集可';
              return `
                <div class="friend-invite-card">
                  <div class="friend-invite-top">
                    <span class="log-tag ${inv.kind === 'bike' ? 'is-full' : 'is-baseline'}">${kindBadge}</span>
                    <strong class="friend-invite-target">${escapeHtml(inv.target_label || (inv.kind === 'bike' ? '車両' : '旅の記録'))}</strong>
                  </div>
                  <div class="friend-invite-meta">送り主：${escapeHtml(inviterName)} ・ 権限：${escapeHtml(roleLabel)}</div>
                  <div class="friend-row-actions">
                    <button type="button" class="btn btn-primary btn-xs" data-respond-direct-inv="${escapeHtml(inv.id)}" data-action="accept">参加</button>
                    <button type="button" class="btn btn-secondary btn-xs" data-respond-direct-inv="${escapeHtml(inv.id)}" data-action="decline">辞退</button>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      </section>
    `
      : '';

  const outgoingSectionHtml =
    outgoingRequests.length > 0 || outgoingInvites.length > 0
      ? `
      <section class="card settings-group" id="friends-outgoing-card">
        <h3 class="settings-title">送信中の申請・招待</h3>
        <div class="friends-list">
          ${outgoingRequests
            .map((req) => {
              const u = req.user || {};
              const name = u.display_name || (u.username ? `@${u.username}` : 'ユーザー');
              return `
                <div class="friend-row">
                  <div class="share-member-identity">
                    ${buildFriendMiniAvatarHtml(u)}
                    <div class="share-member-info">
                      <span class="share-member-name">${escapeHtml(name)}</span>
                      <span class="share-member-meta">フレンド申請中${u.username ? ` ・ @${escapeHtml(u.username)}` : ''}</span>
                    </div>
                  </div>
                  <button type="button" class="btn btn-secondary btn-xs" data-respond-friend-req="${escapeHtml(req.friendship_id)}" data-action="cancel">取消</button>
                </div>
              `;
            })
            .join('')}
          ${outgoingInvites
            .map((inv) => {
              const invitee = inv.invitee || {};
              const name = invitee.display_name || (invitee.username ? `@${invitee.username}` : 'フレンド');
              const kindLabel = inv.kind === 'bike' ? '車両共有' : '旅の共有';
              return `
                <div class="friend-row">
                  <div class="share-member-identity">
                    ${buildFriendMiniAvatarHtml(invitee)}
                    <div class="share-member-info">
                      <span class="share-member-name">${escapeHtml(inv.target_label || kindLabel)}</span>
                      <span class="share-member-meta">${kindLabel} → ${escapeHtml(name)}（招待中）</span>
                    </div>
                  </div>
                  <button type="button" class="btn btn-secondary btn-xs" data-respond-direct-inv="${escapeHtml(inv.id)}" data-action="cancel">取消</button>
                </div>
              `;
            })
            .join('')}
        </div>
      </section>
    `
      : '';

  const friendsListCardHtml = `
    <section class="card settings-group" id="friends-list-card">
      <div class="friends-card-head">
        <h3 class="settings-title">フレンド一覧 <span class="friends-count-pill">${friends.length}</span></h3>
      </div>
      ${
        friends.length === 0
          ? `<p class="settings-desc">まだフレンドがいません。上の検索欄から相手のユーザーIDで追加できます。</p>`
          : `
        <div class="friends-list">
          ${friends
            .map((fr) => {
              const name = fr.display_name || (fr.username ? `@${fr.username}` : 'ユーザー');
              const idText = fr.username ? `@${fr.username}` : 'ID未設定';
              const sharedParts = [];
              if (Number(fr.shared_bike_count || 0) > 0) sharedParts.push(`共通車両 ${fr.shared_bike_count}台`);
              if (Number(fr.shared_trip_count || 0) > 0) sharedParts.push(`共通の旅 ${fr.shared_trip_count}件`);
              const metaText = [idText, ...sharedParts].join(' ・ ');
              return `
                <div class="friend-row" data-friend-row-id="${escapeHtml(fr.id)}">
                  <div class="share-member-identity">
                    ${buildFriendMiniAvatarHtml(fr)}
                    <div class="share-member-info">
                      <span class="share-member-name">${escapeHtml(name)}</span>
                      <span class="share-member-meta">${escapeHtml(metaText)}</span>
                    </div>
                  </div>
                  <button type="button" class="btn btn-danger-ghost btn-xs" data-remove-friend-id="${escapeHtml(fr.id)}" data-friend-name="${escapeHtml(name)}">解除</button>
                </div>
              `;
            })
            .join('')}
        </div>
      `
      }
    </section>
  `;

  return `
    <div class="friends-subview-bar">
      <button type="button" class="btn btn-secondary btn-xs" id="friends-back-to-settings-btn">← 設定へ戻る</button>
      <h2 class="friends-subview-title">フレンド</h2>
    </div>
    ${migrationBannerHtml}
    ${myUsernameCardHtml}
    ${incomingRequestsHtml}
    ${incomingInvitesHtml}
    ${searchCardHtml}
    ${outgoingSectionHtml}
    ${friendsListCardHtml}
  `;
}

function buildSettingsViewHtml() {
  if (state.settingsSubView === 'friends') {
    return buildFriendsViewHtml();
  }
  const ratesMap = normalizeExchangeRates(
    state.settings.exchange_rates,
    state.settings.ntd_to_jpy_rate
  );
  const homeCurrencies = normalizeHomeCurrencies(state.settings.home_currencies, ['JPY']);
  const { fromCurr, toCurr } = getEffectiveRateEditPair(homeCurrencies);
  const pairRateVal = convertCurrency(1, fromCurr, toCurr, ratesMap);
  const pairRateDisplay = formatCrossRateDisplay(pairRateVal);
  const feedback = state.rateFetchFeedback;

  const homeSummaryHint = homeCurrencies.join(' / ');
  const rateSummaryHint = `1 ${fromCurr} = ${pairRateDisplay} ${toCurr}`;

  const homeOrderListHtml = homeCurrencies
    .map((code, idx) => {
      const m = CURRENCIES[code];
      return `
        <div class="home-currency-row">
          <div class="home-currency-left">
            <span class="home-currency-rank ${idx === 0 ? 'is-primary' : ''}">${idx + 1}</span>
            <span class="home-currency-name">${m.flag} <strong>${m.symbol} ${code}</strong> <small>${m.name}${idx === 0 ? '・デフォルト' : ''}</small></span>
          </div>
          <div class="home-currency-actions">
            ${idx > 0 ? `<button type="button" class="spot-move-btn" data-move-home-curr="${code}" data-move-dir="-1" aria-label="優先順位を上げる">↑</button>` : ''}
            ${idx < homeCurrencies.length - 1 ? `<button type="button" class="spot-move-btn" data-move-home-curr="${code}" data-move-dir="1" aria-label="優先順位を下げる">↓</button>` : ''}
            ${
              homeCurrencies.length > 1
                ? `<button type="button" class="care-inline-edit" data-toggle-home-curr="${code}">外す</button>`
                : ''
            }
          </div>
        </div>
      `;
    })
    .join('');

  const homePickerChipsHtml = CURRENCY_ORDER.map((code) => {
    const m = CURRENCIES[code];
    const rankIdx = homeCurrencies.indexOf(code);
    const isSelected = rankIdx >= 0;
    return `
      <button type="button" class="quick-chip ${isSelected ? 'is-active' : ''}" data-toggle-home-curr="${code}">
        ${isSelected ? `✓ #${rankIdx + 1} ` : '＋ '}${m.flag} ${m.symbol} ${code}
      </button>
    `;
  }).join('');

  // 換算先 toCurr 基準で他 5 通貨すべてのレートを一覧表示
  const otherForOverview = CURRENCY_ORDER.filter((c) => c !== toCurr);
  const allRatesGridHtml = otherForOverview
    .map((code) => {
      const m = CURRENCIES[code];
      const isSelected = code === fromCurr;
      const rVal = convertCurrency(1, code, toCurr, ratesMap);
      return `
        <button type="button" class="rate-overview-chip ${isSelected ? 'is-active' : ''}" data-pick-rate-curr="${code}">
          <span>${m.flag} 1 ${code}</span>
          <strong>${formatCrossRateDisplay(rVal)} ${toCurr}</strong>
        </button>
      `;
    })
    .join('');

  const myProfile = getProfileDisplay(state.user?.id, state.user?.email || '');
  const draftNickname =
    state.profileDraftNickname !== null ? state.profileDraftNickname : myProfile.nickname;
  const previewAvatarUrl = state.profileDraftAvatar
    ? state.profileDraftAvatar.dataUrl
    : state.profileDraftRemoveAvatar
      ? ''
      : myProfile.avatarUrl;
  const draftPosX =
    state.profileDraftPosX !== null ? state.profileDraftPosX : myProfile.avatar_pos_x;
  const draftPosY =
    state.profileDraftPosY !== null ? state.profileDraftPosY : myProfile.avatar_pos_y;
  const draftScale =
    state.profileDraftScale !== null ? state.profileDraftScale : myProfile.avatar_scale;
  const draftAvatarStyle = getImageCropStyle(draftPosX, draftPosY, draftScale);
  const previewInitial = ((draftNickname || myProfile.displayName || '?').slice(0, 1) || '?').toUpperCase();
  const hasPreviewAvatar = Boolean(previewAvatarUrl);

  const profileSectionHtml = state.isEditingProfile
    ? `
      <div class="profile-editor-box is-editing">
        <div class="profile-editor-head">
          <div class="profile-avatar-preview-wrap">
            ${
              hasPreviewAvatar
                ? `<button type="button" class="profile-avatar-crop-trigger" id="profile-avatar-crop-trigger" aria-label="プロフィール写真の表示範囲を調整">
                    <span class="user-avatar is-lg"><img src="${escapeHtml(previewAvatarUrl)}" alt="プロフィール写真" style="${draftAvatarStyle}" /></span>
                  </button>`
                : `<span class="user-avatar is-lg is-placeholder" aria-hidden="true">${escapeHtml(previewInitial)}</span>`
            }
          </div>
          <div class="profile-avatar-controls">
            <div class="profile-display-preview">表示名：<strong>${escapeHtml(draftNickname.trim() || myProfile.displayName)}</strong></div>
            <div class="profile-avatar-btns">
              <label class="btn btn-secondary btn-sm profile-avatar-pick-btn" for="profile-avatar-input">
                写真を選択
                <input id="profile-avatar-input" type="file" accept="image/*" hidden />
              </label>
              ${
                hasPreviewAvatar
                  ? `<button type="button" class="btn btn-secondary btn-sm" id="profile-avatar-adjust-btn">位置調整</button>
                     <button type="button" class="btn btn-danger-ghost btn-sm" id="profile-avatar-remove-btn">削除</button>`
                  : ''
              }
            </div>
          </div>
        </div>

        ${
          state.profilesTableMissing
            ? `
          <div class="auth-notice" style="margin:0;">
            <strong>プロフィール機能のSQLが未適用です</strong>
            <span>Supabase の SQL Editor で <code>supabase/add_profiles_and_trip_sharing.sql</code> を実行してください。</span>
          </div>
        `
            : ''
        }

        <form id="profile-form" class="form-stack">
          <div class="field">
            <label for="profile-nickname-input">ニックネーム（表示名）</label>
            <input id="profile-nickname-input" name="nickname" type="text" maxlength="40"
              placeholder="例: ゆうき（共有・旅ログに表示）"
              value="${escapeHtml(draftNickname)}" />
            <span class="field-hint">写真をタップまたは「位置調整」でアイコン位置・拡大を調整できます</span>
          </div>
          <div class="form-actions">
            <button type="button" class="btn btn-secondary" id="cancel-profile-edit-btn" ${state.isSavingProfile ? 'disabled' : ''}>キャンセル</button>
            <button type="submit" class="btn btn-primary btn-grow" id="profile-save-btn" ${state.isSavingProfile || state.profilesTableMissing ? 'disabled' : ''}>
              ${state.isSavingProfile ? '保存中...' : 'プロフィールを保存'}
            </button>
          </div>
        </form>
      </div>
    `
    : `
      <div class="profile-summary-card">
        <div class="profile-summary-left">
          ${buildUserAvatarHtml(myProfile, 'md')}
          <div class="profile-summary-meta">
            <div class="profile-summary-name">${escapeHtml(myProfile.displayName)}</div>
            <div class="profile-summary-sub">${
              state.mode === 'supabase'
                ? escapeHtml(state.user?.email || 'Supabase アカウント')
                : 'ローカルデモユーザー'
            }</div>
          </div>
        </div>
        <button type="button" class="btn btn-secondary btn-xs" id="open-profile-edit-btn">プロフィールを編集</button>
      </div>
    `;

  const accountCardHtml = `
    <section class="card settings-group" id="settings-account-card">
      <div>
        <h3 class="settings-title">アカウント</h3>
        <p class="settings-desc">
          ${
            state.mode === 'supabase'
              ? 'Supabase クラウド自動同期（RLS 保護・オフライン対応）'
              : '現在はローカルデモモードで動作しています（端末内 localStorage 保存）。'
          }
        </p>
      </div>

      ${profileSectionHtml}
    </section>
  `;

  const myProfileRow = (state.profiles || []).find(
    (p) => String(p.id) === String(state.user?.id || '')
  );
  const currentPolicyVer = APP_CONFIG.POLICY_VERSION || 'v1.0';
  const hasAgreedCurrentPolicy = myProfileRow?.agreed_policy_version === currentPolicyVer;
  const policyReconfirmCardHtml =
    state.mode === 'supabase' && !hasAgreedCurrentPolicy
      ? `
      <section class="card settings-policy-banner" id="settings-policy-reconfirm-card">
        <div class="settings-policy-banner-text">
          <strong>プライバシーポリシー・利用規約（${escapeHtml(currentPolicyVer)}）</strong>
          <p>クローズドβ版規約の内容をご確認のうえ、同意を記録してください。</p>
        </div>
        <div class="settings-policy-banner-actions">
          <button type="button" class="btn btn-secondary btn-xs" data-open-policy-modal>内容を確認</button>
          <button type="button" class="btn btn-primary btn-xs" id="settings-policy-agree-btn">同意して記録</button>
        </div>
      </section>
    `
      : '';

  const ownerAdminCardHtml = state.isOwnerAdmin
    ? (() => {
        const newCnt = Number(state.ownerReceivedFeedbackCount || 0);
        const badgeText = newCnt > 99 ? '99+' : String(newCnt);
        return `
        <section class="card settings-group owner-admin-entry-card" id="settings-owner-admin-card">
          <button type="button" class="owner-admin-entry-btn" id="open-owner-feedback-admin-btn">
            <div class="owner-admin-entry-left">
              <div class="owner-admin-entry-title-row">
                <h3 class="settings-title" style="margin:0;">運営管理（ご意見・不具合管理）</h3>
                ${
                  newCnt > 0
                    ? `<span class="owner-new-badge" aria-label="未確認の報告が${newCnt}件あります">${badgeText}</span>`
                    : ''
                }
              </div>
              <p class="settings-desc" style="margin-top:2px;">テスターからのご意見・不具合報告の閲覧・ステータス更新・返信を行います。</p>
            </div>
            <span class="friends-entry-arrow" aria-hidden="true">›</span>
          </button>
        </section>
      `;
      })()
    : '';

  const FEEDBACK_CAT_OPTIONS = [
    { id: 'bug', label: '不具合' },
    { id: 'feature', label: '機能要望' },
    { id: 'ux', label: '使いやすさ' },
    { id: 'other', label: 'その他' },
  ];
  const FEEDBACK_STATUS_META = {
    received: { label: '受付済み', cls: 'is-received' },
    reviewing: { label: '確認中', cls: 'is-reviewing' },
    planned: { label: '対応予定', cls: 'is-planned' },
    done: { label: '完了', cls: 'is-done' },
    wontfix: { label: '見送り', cls: 'is-wontfix' },
  };
  const myFeedbackListHtml =
    state.myFeedbackReports.length === 0
      ? `<p class="settings-desc" style="margin:6px 0 0;">送信履歴はまだありません。</p>`
      : `
        <div class="fb-history-list">
          ${state.myFeedbackReports
            .map((r) => {
              const st = FEEDBACK_STATUS_META[r.status] || FEEDBACK_STATUS_META.received;
              const cat =
                FEEDBACK_CAT_OPTIONS.find((c) => c.id === r.category)?.label || 'その他';
              const attUrl = r.attachment_path
                ? state.feedbackAttachmentUrlMap.get(r.attachment_path) ||
                  (String(r.attachment_path).startsWith('data:') ? r.attachment_path : '')
                : '';
              const dateStr = r.created_at
                ? new Date(r.created_at).toLocaleString('ja-JP', {
                    year: 'numeric',
                    month: '2-digit',
                    day: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : '';
              return `
                <article class="fb-history-item">
                  <div class="fb-history-head">
                    <div class="fb-history-badges">
                      <span class="fb-cat-badge is-${escapeHtml(r.category || 'other')}">${escapeHtml(cat)}</span>
                      <span class="fb-status-badge ${st.cls}">${escapeHtml(st.label)}</span>
                    </div>
                    <span class="fb-history-date">${escapeHtml(dateStr)}</span>
                  </div>
                  <p class="fb-history-msg">${escapeHtml(r.message || '').replace(/\n/g, '<br>')}</p>
                  ${
                    attUrl
                      ? `
                    <button type="button" class="fb-attach-thumb-btn" data-open-fb-img="${escapeHtml(attUrl)}" aria-label="添付画像を拡大">
                      <img src="${escapeHtml(attUrl)}" alt="添付画像" loading="lazy" />
                      <span>🔍 添付画像を拡大</span>
                    </button>
                  `
                      : ''
                  }
                  ${
                    r.owner_reply
                      ? `
                    <div class="fb-owner-reply-box">
                      <div class="fb-owner-reply-label">運営からの返信</div>
                      <p class="fb-owner-reply-text">${escapeHtml(r.owner_reply).replace(/\n/g, '<br>')}</p>
                    </div>
                  `
                      : ''
                  }
                </article>
              `;
            })
            .join('')}
        </div>
      `;

  const feedbackCardHtml = `
    <details class="card care-details-card" id="settings-feedback-details" ${state.settingsFeedbackOpen ? 'open' : ''}>
      <summary class="care-details-summary">
        <div class="care-details-summary-left">
          <span class="care-details-chevron">▸</span>
          <h3 class="care-card-title">ご意見・不具合報告</h3>
        </div>
        <span class="field-hint">${state.myFeedbackReports.length > 0 ? `履歴 ${state.myFeedbackReports.length}件` : '送信フォーム'}</span>
      </summary>
      <div class="care-details-content">
        <p class="settings-desc">バグ報告・欲しい機能・使いにくい点などをお気軽にお送りください。</p>
        <form id="feedback-report-form" class="form-stack">
          <div class="field">
            <label>カテゴリ</label>
            <div class="quick-chip-row" role="group" aria-label="フィードバックカテゴリ">
              ${FEEDBACK_CAT_OPTIONS.map(
                (c) => `
                <button type="button" class="quick-chip ${state.feedbackDraftCategory === c.id ? 'is-active' : ''}" data-fb-cat="${c.id}">
                  ${escapeHtml(c.label)}
                </button>
              `
              ).join('')}
            </div>
          </div>
          <div class="field">
            <label for="feedback-message-input">内容（最大2000文字）</label>
            <textarea id="feedback-message-input" rows="3" maxlength="2000" required placeholder="起きた状況やご要望をご記入ください...">${escapeHtml(state.feedbackDraftMessage || '')}</textarea>
          </div>
          <div class="field">
            <label>スクリーンショット添付（任意・1枚）</label>
            <div class="fb-attach-controls">
              <button type="button" class="btn btn-secondary btn-xs" id="feedback-attach-pick-btn">🖼️ 画像を選ぶ</button>
              ${
                state.feedbackDraftAttachment
                  ? `<button type="button" class="btn btn-danger-ghost btn-xs" id="feedback-attach-clear-btn">添付を削除</button>`
                  : ''
              }
              <input type="file" id="feedback-attach-input" accept="image/*" hidden />
            </div>
            ${
              state.feedbackDraftAttachment?.dataUrl
                ? `
              <div class="fb-attach-draft-preview">
                <img src="${escapeHtml(state.feedbackDraftAttachment.dataUrl)}" alt="添付プレビュー" />
                <span>${state.feedbackDraftAttachment.width}×${state.feedbackDraftAttachment.height} (${formatBytes(state.feedbackDraftAttachment.compressedSize)})</span>
              </div>
            `
                : ''
            }
            <span class="field-hint">送信時にアプリバージョン（${escapeHtml(APP_CONFIG.APP_VERSION || 'v124')}）・画面幅・ブラウザ種別・直近タブ名を自動添付します（GPS座標・メールアドレスは送信されません）。</span>
          </div>
          <button type="submit" class="btn btn-primary btn-block" id="feedback-submit-btn" ${state.isSubmittingFeedback ? 'disabled' : ''}>
            ${state.isSubmittingFeedback ? '送信中...' : 'ご意見・不具合を送信'}
          </button>
        </form>

        <details class="fb-history-details" id="settings-feedback-history-details" ${state.settingsFeedbackHistoryOpen ? 'open' : ''}>
          <summary class="fb-history-summary">
            <span class="care-details-chevron">▸</span>
            <span>あなたの送信履歴 (${state.myFeedbackReports.length}件)</span>
          </summary>
          <div class="fb-history-details-body">
            ${myFeedbackListHtml}
          </div>
        </details>
      </div>
    </details>
  `;

  const syncDataActionsCardHtml = `
    <section class="card settings-group" id="settings-sync-actions-card">
      <div>
        <h3 class="settings-title">同期・データ管理・アカウント</h3>
        <p class="settings-desc">最新データの同期・バックアップ出力・規約確認・ログアウト・退会を行えます。</p>
      </div>

      <div class="form-stack">
        <button type="button" class="btn btn-secondary btn-block" id="manual-sync-btn" ${state.isManualSyncing ? 'disabled' : ''}>
          ${state.isManualSyncing ? '🔄 同期・キャッシュ更新中...' : '🔄 データを同期'}
        </button>
        <button type="button" class="btn btn-secondary btn-block" id="export-json-btn">💾 全データをJSONバックアップ出力</button>
        <button type="button" class="btn btn-secondary btn-block" data-open-policy-modal>📄 プライバシーポリシー・利用規約（${escapeHtml(currentPolicyVer)}）</button>
        ${
          state.mode === 'demo'
            ? `<button type="button" class="btn btn-secondary btn-block" id="reset-demo-btn">🧪 デモ用サンプルデータを初期化</button>`
            : ''
        }
        <button type="button" class="btn btn-danger-ghost btn-block" id="logout-btn">
          ${state.mode === 'supabase' ? 'ログアウト' : 'ログイン画面へ戻る'}
        </button>
      </div>
    </section>
  `;

  const pillStyle = state.vehiclePillStyle === 'underline' ? 'underline' : 'border-bg';
  const pillStyleLabel = pillStyle === 'underline' ? 'アンダーバー' : '枠線・背景';
  const activePreviewId = state.settingsPreviewActiveId === 'hayabusa' ? 'hayabusa' : 'ninja_h2';
  const pillPreviewItems = [
    {
      id: 'ninja_h2',
      name: 'Ninja H2',
      pillTheme: getBikePillThemeConfig('h2_mirror_green'),
      active: activePreviewId === 'ninja_h2',
    },
    {
      id: 'hayabusa',
      name: '隼',
      pillTheme: getBikePillThemeConfig('white_racing_blue'),
      active: activePreviewId === 'hayabusa',
    },
  ];

  const displaySettingsCardHtml = `
    <details class="card care-details-card" id="settings-display-details" ${state.settingsDisplayOpen ? 'open' : ''}>
      <summary class="care-details-summary">
        <div class="care-details-summary-left">
          <span class="care-details-chevron">▸</span>
          <h3 class="care-card-title">表示設定</h3>
        </div>
        <span class="field-hint">${escapeHtml(pillStyleLabel)}</span>
      </summary>
      <div class="care-details-content">
        <div class="field">
          <label>車両タブのデザイン</label>
          <div class="pill-style-segment" role="radiogroup" aria-label="車両タブのデザイン">
            <button type="button" class="pill-style-seg-btn ${pillStyle === 'border-bg' ? 'is-active' : ''}" data-vehicle-pill-style="border-bg" role="radio" aria-checked="${pillStyle === 'border-bg'}">
              枠線・背景
            </button>
            <button type="button" class="pill-style-seg-btn ${pillStyle === 'underline' ? 'is-active' : ''}" data-vehicle-pill-style="underline" role="radio" aria-checked="${pillStyle === 'underline'}">
              アンダーバー
            </button>
          </div>
          <div class="pill-style-preview-row" aria-label="車両タブの凡例プレビュー">
            ${pillPreviewItems
              .map((item) => {
                const isEntering =
                  item.active && state.justActivatedPillKey === `preview:${item.id}`;
                return `
              <button type="button" class="bike-pill is-vehicle-pill ${item.pillTheme.className} ${item.active ? 'is-active' : ''} ${isEntering ? 'is-bar-entering' : ''}" data-pill-preview-pick="${item.id}" style="${item.pillTheme.styleAttr}">
                <span class="bike-pill-inner">
                  <span class="bike-pill-label">${escapeHtml(item.name)}</span>
                  <span class="bike-pill-bar-track" aria-hidden="true"><span class="bike-pill-bar"></span></span>
                </span>
              </button>
            `;
              })
              .join('')}
          </div>
          <span class="field-hint">凡例をタップすると選択時の表示とアニメーションを試せます</span>
        </div>

        <div class="field" style="margin-top:12px;">
          <label>記録画面の初期タブ</label>
          <div class="pill-style-segment" role="radiogroup" aria-label="記録画面の初期タブ">
            <button type="button" class="pill-style-seg-btn ${state.garageDefaultTab === 'showcase' ? 'is-active' : ''}" data-garage-default-tab="showcase" role="radio" aria-checked="${state.garageDefaultTab === 'showcase'}">
              愛車
            </button>
            <button type="button" class="pill-style-seg-btn ${state.garageDefaultTab === 'fuel' ? 'is-active' : ''}" data-garage-default-tab="fuel" role="radio" aria-checked="${state.garageDefaultTab === 'fuel'}">
              燃費記録
            </button>
          </div>
          <span class="field-hint">アプリ起動時に「記録」画面で最初に開くタブを選べます</span>
        </div>
      </div>
    </details>
  `;

  const friendsOv = state.friendsOverview || {};
  const friendsPendingCnt = Number(friendsOv.pending_count || 0);
  const friendsCount = Array.isArray(friendsOv.friends) ? friendsOv.friends.length : 0;
  const friendsEntryCardHtml = `
    <section class="card settings-group" id="settings-friends-entry-card">
      <button type="button" class="friends-entry-trigger" id="open-friends-view-btn">
        <div class="friends-entry-left">
          <div class="friends-entry-title-row">
            <h3 class="settings-title">フレンド</h3>
            ${
              friendsPendingCnt > 0
                ? `<span class="friends-count-pill is-alert">${friendsPendingCnt > 9 ? '9+' : friendsPendingCnt}</span>`
                : `<span class="friends-count-pill">${friendsCount}人</span>`
            }
          </div>
          <p class="settings-desc" style="margin-top:2px;">
            ${
              friendsOv.missingMigration
                ? 'ユーザーID・フレンド機能（DBマイグレーション案内）'
                : friendsOv.my_username
                  ? `あなたのID：@${escapeHtml(friendsOv.my_username)} ・ 車両や旅をコードなしで招待`
                  : 'ユーザーIDを設定するとフレンド検索・直接招待がもっと便利になります'
            }
          </p>
        </div>
        <span class="friends-entry-arrow" aria-hidden="true">›</span>
      </button>
    </section>
  `;

  return `
    ${policyReconfirmCardHtml}

    ${accountCardHtml}

    ${ownerAdminCardHtml}

    ${friendsEntryCardHtml}

    ${displaySettingsCardHtml}

    <details class="card care-details-card" id="settings-home-currency-details" ${state.settingsHomeCurrencyOpen ? 'open' : ''}>
      <summary class="care-details-summary">
        <div class="care-details-summary-left">
          <span class="care-details-chevron">▸</span>
          <h3 class="care-card-title">生活拠点通貨の設定</h3>
        </div>
        <span class="field-hint">${escapeHtml(homeSummaryHint)}</span>
      </summary>
      <div class="care-details-content">
        <p class="settings-desc">全体サマリー画面で表示する拠点通貨と順番を選びます。<strong>1番目</strong>がデフォルト表示となり、選んでいない通貨は「他通貨」枠で生活拠点通貨へ換算合算できます。</p>

        <div class="home-currency-list" aria-label="選択中の生活拠点通貨">
          ${homeOrderListHtml}
        </div>

        <div class="field">
          <label>通貨を追加・切り替え（タップで選択 / 解除）</label>
          <div class="quick-chip-row">${homePickerChipsHtml}</div>
        </div>
      </div>
    </details>

    <details class="card care-details-card" id="settings-rate-details" ${state.settingsRateOpen ? 'open' : ''}>
      <summary class="care-details-summary">
        <div class="care-details-summary-left">
          <span class="care-details-chevron">▸</span>
          <h3 class="care-card-title">為替レート設定</h3>
        </div>
        <span class="field-hint">${escapeHtml(rateSummaryHint)}</span>
      </summary>
      <div class="care-details-content">
        <p class="settings-desc">全6通貨間の換算レートを確認・手動更新できます。オフライン時やAPIエラー時は保存済みレートにフォールバックします。</p>

        <form id="rate-form" class="form-stack">
          <div class="rate-pair-picker">
            <div class="field">
              <label for="setting-rate-from">変換元（1単位）</label>
              <select id="setting-rate-from" name="rate_from">
                ${CURRENCY_ORDER.map((code) => {
                  const m = CURRENCIES[code];
                  return `<option value="${code}" ${code === fromCurr ? 'selected' : ''}>${m.flag} ${code} (${m.symbol})</option>`;
                }).join('')}
              </select>
            </div>
            <button type="button" class="rate-swap-btn" id="swap-rate-pair-btn" aria-label="変換元と換算先を入れ替え">⇄</button>
            <div class="field">
              <label for="setting-rate-to">換算先</label>
              <select id="setting-rate-to" name="rate_to">
                ${CURRENCY_ORDER.map((code) => {
                  const m = CURRENCIES[code];
                  return `<option value="${code}" ${code === toCurr ? 'selected' : ''}>${m.flag} ${code} (${m.symbol})</option>`;
                }).join('')}
              </select>
            </div>
          </div>

          <div class="field">
            <label for="setting-rate-input">手動為替レート（1 ${fromCurr} あたりの ${toCurr}）</label>
            <div class="rate-input-row">
              <span class="rate-eq-label">1 ${fromCurr} =</span>
              <input id="setting-rate-input" name="rate" type="number" inputmode="decimal" required min="0.0001" max="100000" step="any"
                value="${pairRateDisplay}" />
              <span class="rate-eq-label">${toCurr}</span>
            </div>
          </div>

          <div class="form-actions">
            <button type="submit" class="btn btn-primary btn-grow">${fromCurr} → ${toCurr} のレートを保存</button>
          </div>
        </form>

        <button type="button" class="btn btn-secondary btn-block" id="fetch-rate-api-btn" ${state.isFetchingRate ? 'disabled' : ''}>
          ${state.isFetchingRate ? '公開為替APIへ接続中...' : '🔄 最新レートを自動取得（全通貨一括）'}
        </button>

        <div class="rate-overview-grid" aria-label="${toCurr}基準の全通貨為替レート">
          ${allRatesGridHtml}
        </div>

        <div class="rate-status-box ${feedback ? `is-${feedback.type}` : ''}" id="rate-status-box">
          ${
            feedback
              ? `<strong>${feedback.type === 'fallback' ? 'フォールバック適用:' : '更新完了:'}</strong> ${escapeHtml(feedback.message)}`
              : `現在の適用レート: <strong>1 ${fromCurr} = ${pairRateDisplay} ${toCurr}</strong>（${state.settings.rate_source === 'api' ? 'API取得' : '手動設定'}${state.settings.rate_updated_at ? `・${escapeHtml(formatDateTime(state.settings.rate_updated_at))}` : ''}）`
          }
        </div>
      </div>
    </details>

    ${(() => {
      const sharedBikes = getGarageBikes().filter((b) => isBikeShared(b));
      const sharingHint = sharedBikes.length > 0 ? `${sharedBikes.length}台共有中` : '招待コードで同期';
      return `
    <details class="card care-details-card" id="settings-sharing-details" ${state.settingsSharingOpen ? 'open' : ''}>
      <summary class="care-details-summary">
        <div class="care-details-summary-left">
          <span class="care-details-chevron">▸</span>
          <h3 class="care-card-title">車両の共有</h3>
        </div>
        <span class="field-hint">${escapeHtml(sharingHint)}</span>
      </summary>
      <div class="care-details-content">
        <p class="settings-desc">
          オーナーから受け取った6桁の招待コードを入力すると、対象の車両が一覧に追加され、給油・整備・消耗品・写真がリアルタイム同期されます。
        </p>
        <div class="form-stack">
          <button type="button" class="btn btn-primary btn-block" data-action="join-shared-bike">👥 招待コードで車両を追加</button>
          ${
            sharedBikes.length > 0
              ? `
            <div class="settings-shared-list">
              ${sharedBikes
                .map((b) => {
                  const ownerFlag = isBikeOwner(b);
                  const memberCount = getBikeMembersForBike(b.id).length;
                  return `
                    <div class="settings-shared-row">
                      <div style="min-width:0;">
                        <strong style="font-size:13px;">${escapeHtml(b.name)}</strong>
                        <div style="font-size:11px;color:#64748b;">${ownerFlag ? `オーナー（メンバー ${memberCount}人と共有中）` : '共有メンバーとして参加中'}</div>
                      </div>
                      <button type="button" class="btn btn-secondary btn-sm" data-share-bike="${escapeHtml(b.id)}">管理</button>
                    </div>
                  `;
                })
                .join('')}
            </div>
          `
              : ''
          }
        </div>
      </div>
    </details>
      `;
    })()}

    ${feedbackCardHtml}

    ${syncDataActionsCardHtml}

    <section class="card settings-group">
      <h3 class="settings-title">オフライン保存・PWA仕様</h3>
      <div class="log-meta-strip" style="flex-direction:column;gap:5px;">
        <span>• ローカルデータ保存: <strong>IndexedDB 自動保存（起動時即時表示＋裏側自動同期）</strong></span>
        <span>• オフライン未同期キュー: <strong>${state.pendingSyncCount > 0 ? `未同期 ${state.pendingSyncCount} 件（オンライン復帰時に自動送信）` : '0 件（同期済み）'}</strong></span>
        <span>• 主要画像ローカルキャッシュ: <strong id="settings-key-image-stats">${state.keyImageCacheStats ? `${state.keyImageCacheStats.count} / ${state.keyImageCacheStats.max} 枚（車両カバー・旅ヘッダー・プロフィール）` : '最大 180 枚まで自動管理'}</strong></span>
        <span>• 対応通貨: JPY / NTD / USD / EUR / KRW / THB（6通貨・自動為替換算）</span>
        <span>• 写真自動圧縮: 長辺 ${APP_CONFIG.IMAGE_MAX_DIMENSION}px 以下 / JPEG 品質 ${Math.round(APP_CONFIG.IMAGE_JPEG_QUALITY * 100)}%</span>
        <span>• オイル交換目安: 車両ごとに設定可能（既定 ${formatNumber(APP_CONFIG.OIL_CHANGE_INTERVAL_KM)} km）</span>
        <span>• Supabase 設定状態: ${isSupabaseConfigured() ? '設定済み' : '未設定（config.js を編集してください）'}</span>
      </div>
    </section>

    ${
      state.mode === 'supabase'
        ? `
      <section class="card settings-group" id="settings-delete-account-card">
        <button type="button" class="btn btn-danger-outline btn-block" id="open-delete-account-btn" ${state.isOwnerAdmin ? 'title="運営オーナーアカウントは安全保護のためアプリから削除できません"' : ''}>
          アカウントを削除（退会）
        </button>
        ${
          state.isOwnerAdmin
            ? `<span class="field-hint">※運営オーナーアカウントは誤削除防止のため保護されています。</span>`
            : ''
        }
      </section>
    `
        : ''
    }
  `;
}

// ============================================================================
// イベントバインディング
// ============================================================================
function bindMainEvents() {
  // ヘッダー同期ピルタップ -> オンライン時は未同期送信＆再同期、オフライン時は状況通知
  document.getElementById('header-sync-pill')?.addEventListener('click', async () => {
    if (state.mode !== 'supabase') return;
    if (!repo.isOnline()) {
      showToast(
        state.pendingSyncCount > 0
          ? `オフライン保存済み（未同期 ${state.pendingSyncCount} 件）。電波回復後に自動送信します`
          : 'オフライン中です（端末内のキャッシュを表示中）',
        'warn'
      );
      return;
    }
    await refreshAllData({ silent: false, announceSynced: true, ensureRealtime: true });
    if (!state.loadError && state.pendingSyncCount === 0) {
      showToast('最新データと同期しました', 'success');
    }
  });

  // エラーバナーの再試行・ログアウト
  document.getElementById('banner-retry-btn')?.addEventListener('click', async () => {
    await refreshAllData({ silent: false, announceSynced: true, ensureRealtime: true });
    if (!state.loadError) {
      showToast('データを読み込みました', 'success');
    }
  });
  document.getElementById('banner-logout-btn')?.addEventListener('click', () => {
    requestLogoutWithConfirm();
  });

  // ボトムナビ切替
  appRoot.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextNav = btn.getAttribute('data-nav');
      if (nextNav === 'trips' && state.activeNav === 'trips') {
        if (state.activeTripAlbumView) {
          state.activeTripAlbumView = false;
        } else {
          state.activeTripId = null;
        }
      } else if (nextNav !== 'trips') {
        state.activeTripAlbumView = false;
      }
      if (nextNav === 'garage' && state.activeNav === 'garage' && state.activeShowcaseGalleryBikeId) {
        state.activeShowcaseGalleryBikeId = null;
        state.showcaseGallerySelectMode = false;
        state.showcaseGallerySelectedIds.clear();
      } else if (nextNav !== 'garage') {
        state.showcaseGallerySelectMode = false;
        state.showcaseGallerySelectedIds.clear();
      }
      if (nextNav === 'garage' && state.activeNav !== 'garage') {
        state.shouldEnsureSelectedPillVisible = true;
      }
      if (nextNav !== 'settings') {
        state.lastContentNav = nextNav;
      }
      state.activeNav = nextNav;
      state.customTrackersOpen = false;
      state.editingRentalSessionId = null;
      state.careTipsOpen = false;
      state.settingsHomeCurrencyOpen = false;
      if (nextNav === 'settings') {
        loadMyFeedbackReports({ rerender: true }).catch(() => {});
        if (state.isOwnerAdmin) {
          repo
            .countReceivedFeedbackForOwner()
            .then((cnt) => {
              if (cnt !== state.ownerReceivedFeedbackCount) {
                state.ownerReceivedFeedbackCount = cnt;
                render();
              }
            })
            .catch(() => {});
        }
      }
      state.settingsRateOpen = false;
      state.settingsSharingOpen = false;
      state.profileDraftNickname = null;
      state.profileDraftAvatar = null;
      state.profileDraftRemoveAvatar = false;
      state.fuelHistoryShowAll = false;
      state.maintHistoryShowAll = false;
      state.maintHistoryCategory = 'all';
      window.scrollTo({ top: 0, behavior: 'instant' });
      render();
    });
  });

  // 記録タブ「所有車両 / レンタル / 気になる」切替
  appRoot.querySelectorAll('[data-garage-ownership]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTab = normalizeOwnershipCategory(btn.getAttribute('data-garage-ownership'));
      if (state.garageOwnershipTab === nextTab) return;
      state.garageOwnershipTab = nextTab;
      state.editingRentalSessionId = null;
      const resolvedId = resolveVehicleIdForCategory(nextTab);
      if (resolvedId) {
        state.activeBikeId = resolvedId;
        localStorage.setItem(SELECTED_BIKE_KEY, resolvedId);
        rememberSelectedVehicleForCategory(nextTab, resolvedId);
      }
      state.shouldEnsureSelectedPillVisible = true;
      state.customTrackersOpen = false;
      state.editingRentalSessionId = null;
      state.careTipsOpen = false;
      state.fuelHistoryShowAll = false;
      state.maintHistoryShowAll = false;
      state.maintHistoryCategory = 'all';
      render();
    });
  });

  // 車両切替ピル
  appRoot.querySelectorAll('[data-select-bike]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextBikeId = btn.getAttribute('data-select-bike');
      state.activeBikeId = nextBikeId;
      state.justActivatedPillKey = nextBikeId ? `garage:${nextBikeId}` : null;
      const picked = state.bikes.find((b) => b.id === state.activeBikeId);
      if (picked) {
        const pickedCat = normalizeOwnershipCategory(picked.ownership_type);
        state.garageOwnershipTab = pickedCat;
        rememberSelectedVehicleForCategory(pickedCat, picked.id);
      }
      // 同一カテゴリ内で見えているチップをタップした際はスクロール位置を勝手に動かさない
      state.shouldEnsureSelectedPillVisible = false;
      state.customTrackersOpen = false;
      state.editingRentalSessionId = null;
      state.careTipsOpen = false;
      state.fuelHistoryShowAll = false;
      state.maintHistoryShowAll = false;
      state.maintHistoryCategory = 'all';
      localStorage.setItem(SELECTED_BIKE_KEY, state.activeBikeId);
      render();
    });
  });

  // 車両管理から「選択」（記録ページへ遷移せず、その場で選択状態・テーマを切り替え）
  appRoot.querySelectorAll('[data-open-bike]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeBikeId = btn.getAttribute('data-open-bike');
      const picked = state.bikes.find((b) => b.id === state.activeBikeId);
      if (picked) {
        const pickedCat = normalizeOwnershipCategory(picked.ownership_type);
        state.garageOwnershipTab = pickedCat;
        rememberSelectedVehicleForCategory(pickedCat, picked.id);
      }
      state.shouldEnsureSelectedPillVisible = true;
      state.customTrackersOpen = false;
      state.editingRentalSessionId = null;
      state.careTipsOpen = false;
      state.fuelHistoryShowAll = false;
      state.maintHistoryShowAll = false;
      state.maintHistoryCategory = 'all';
      localStorage.setItem(SELECTED_BIKE_KEY, state.activeBikeId);
      render();
    });
  });

  // 車両内タブ（燃費 / メンテナンス）
  appRoot.querySelectorAll('[data-bike-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeBikeTab = btn.getAttribute('data-bike-tab');
      state.customTrackersOpen = false;
      state.editingRentalSessionId = null;
      state.careTipsOpen = false;
      state.fuelHistoryShowAll = false;
      state.maintHistoryShowAll = false;
      state.maintHistoryCategory = 'all';
      render();
    });
  });

  // 給油履歴「全て見る →」/「← 戻る」
  appRoot.querySelectorAll('[data-action="open-all-fuel-logs"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.fuelHistoryShowAll = true;
      render();
      document.querySelector('.fuel-all-header')?.scrollIntoView({ behavior: 'instant', block: 'start' });
    });
  });
  appRoot.querySelectorAll('[data-action="close-all-fuel-logs"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.fuelHistoryShowAll = false;
      render();
    });
  });

  // メンテナンス履歴「全て見る →」/「← 戻る」/ カテゴリ別タブ
  appRoot.querySelectorAll('[data-action="open-all-maint-logs"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.maintHistoryShowAll = true;
      state.maintHistoryCategory = 'all';
      render();
      document.querySelector('.fuel-all-header')?.scrollIntoView({ behavior: 'instant', block: 'start' });
    });
  });
  appRoot.querySelectorAll('[data-action="close-all-maint-logs"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.maintHistoryShowAll = false;
      render();
    });
  });
  appRoot.querySelectorAll('[data-maint-cat-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.maintHistoryCategory = btn.getAttribute('data-maint-cat-tab') || 'all';
      render();
    });
  });

  // 燃費グラフ描画（燃費タブ表示時）
  if (
    state.activeNav === 'garage' &&
    state.activeBikeTab === 'fuel' &&
    !state.fuelHistoryShowAll &&
    state.bikes.length > 0
  ) {
    const activeBike = state.bikes.find((b) => b.id === state.activeBikeId) || state.bikes[0];
    const stats = calculateBikeStats(activeBike, state.fuelLogs, state.maintenanceLogs, state.tripLogs);
    const chartContainer = document.getElementById('fuel-chart-container');
    renderFuelChart(chartContainer, {
      points: stats.chartPoints,
      avgKmPerLiter: stats.avgKmPerLiter,
      currency: activeBike.currency,
    });
  }

  // サマリー車両別月次コスト推移グラフ描画
  if (
    state.activeNav === 'summary' &&
    state.summaryBikeFilterId &&
    state.summaryBikeFilterId !== 'all'
  ) {
    const targetBike = state.bikes.find((b) => b.id === state.summaryBikeFilterId);
    const monthlyContainer = document.getElementById('summary-monthly-chart-container');
    if (targetBike && monthlyContainer) {
      const activePeriod = ['6m', '12m', 'all'].includes(state.summaryPeriod)
        ? state.summaryPeriod
        : 'all';
      const monthly = buildMonthlyCostSeriesForBike(targetBike, activePeriod);
      const bikeTheme = resolveBikeTheme(targetBike);
      renderSummaryMonthlyChart(monthlyContainer, {
        months: monthly.months,
        currency: normalizeCurrencyCode(targetBike.currency, 'JPY'),
        chartColor: getVehicleSummaryChartColor(targetBike),
        finish: bikeTheme.finish,
      });
    }
  }

  // FAB ボタン
  document.getElementById('main-fab-btn')?.addEventListener('click', () => {
    if (state.activeNav === 'garage' && state.activeShowcaseGalleryBikeId) {
      const input = document.getElementById('showcase-gallery-upload-input');
      if (input) input.click();
      return;
    }
    if (state.activeNav === 'trips') {
      const viewingTrip = state.activeTripId
        ? state.tripLogs.find((t) => t.id === state.activeTripId)
        : null;
      if (viewingTrip) {
        if (state.activeTripDetailTab === 'cost') {
          openTripExpenseEditor(viewingTrip, null, 'toll');
        } else {
          openTripSpotEditor(viewingTrip, null);
        }
      } else {
        openTripEditor(null);
      }
      return;
    }
    if (state.activeBikeTab === 'showcase' || state.activeBikeTab === 'fuel') {
      openAddFuelModal();
    } else {
      openAddMaintenanceModal();
    }
  });

  // 愛車ショーケース画面のイベント
  appRoot.querySelectorAll('[data-open-showcase-edit]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const bikeId = btn.getAttribute('data-open-showcase-edit');
      const targetBike = state.bikes.find((b) => b.id === bikeId);
      if (targetBike) openBikeShowcaseEditor(targetBike);
    });
  });
  appRoot.querySelectorAll('[data-toggle-showcase-parts]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const bikeId = btn.getAttribute('data-toggle-showcase-parts');
      if (!bikeId) return;
      if (state.showcasePartsExpandedIds.has(bikeId)) {
        state.showcasePartsExpandedIds.delete(bikeId);
      } else {
        state.showcasePartsExpandedIds.add(bikeId);
      }
      render();
    });
  });
  appRoot.querySelectorAll('[data-open-showcase-photo]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const targetBike =
        state.bikes.find((b) => b.id === state.activeBikeId) ||
        getVehiclesByOwnership(state.garageOwnershipTab)[0];
      if (!targetBike) return;
      const galleryData = resolveShowcaseGalleryData(targetBike);
      const shelf = galleryData.shelfPhotos;
      if (!shelf.length) return;
      const idx = Math.max(0, Math.min(shelf.length - 1, Number(btn.getAttribute('data-open-showcase-photo')) || 0));
      openShowcaseLightbox(targetBike, shelf, idx, { isBestShotContext: true });
    });
  });
  appRoot.querySelectorAll('[data-open-showcase-gallery]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const bikeId = btn.getAttribute('data-open-showcase-gallery');
      if (!bikeId) return;
      const requestedFilter = btn.getAttribute('data-gallery-filter');
      state.activeShowcaseGalleryBikeId = bikeId;
      state.showcaseGalleryFilter = requestedFilter === 'all' ? 'all' : 'pinned';
      state.showcaseGallerySelectMode = false;
      state.showcaseGallerySelectedIds.clear();
      window.scrollTo({ top: 0, behavior: 'instant' });
      render();
    });
  });
  appRoot.querySelectorAll('[data-action="close-showcase-gallery"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeShowcaseGalleryBikeId = null;
      state.showcaseGallerySelectMode = false;
      state.showcaseGallerySelectedIds.clear();
      window.scrollTo({ top: 0, behavior: 'instant' });
      render();
    });
  });
  appRoot.querySelectorAll('[data-action="toggle-gallery-select-mode"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.showcaseGallerySelectMode = !state.showcaseGallerySelectMode;
      state.showcaseGallerySelectedIds.clear();
      render();
    });
  });
  appRoot.querySelectorAll('[data-showcase-gallery-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.getAttribute('data-showcase-gallery-filter');
      if (next === 'pinned' || next === 'all') {
        state.showcaseGalleryFilter = next;
        state.showcaseGallerySelectMode = false;
        state.showcaseGallerySelectedIds.clear();
        render();
      }
    });
  });
  appRoot.querySelectorAll('[data-gallery-tile-index]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const bike = state.bikes.find((b) => b.id === state.activeShowcaseGalleryBikeId);
      if (!bike) return;
      const photoId = btn.getAttribute('data-gallery-photo-id');
      if (state.showcaseGallerySelectMode) {
        if (!photoId) return;
        if (state.showcaseGallerySelectedIds.has(photoId)) {
          state.showcaseGallerySelectedIds.delete(photoId);
        } else {
          state.showcaseGallerySelectedIds.add(photoId);
        }
        render();
        return;
      }
      const galleryData = resolveShowcaseGalleryData(bike);
      const isBestTab = state.showcaseGalleryFilter !== 'all';
      const list = isBestTab ? galleryData.orderedBestShots : galleryData.allPhotosSorted;
      if (!list.length) return;
      const idx = Math.max(0, Math.min(list.length - 1, Number(btn.getAttribute('data-gallery-tile-index')) || 0));
      openShowcaseLightbox(bike, list, idx, { isBestShotContext: isBestTab });
    });
  });
  appRoot.querySelectorAll('[data-gallery-bulk-action]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const bike = state.bikes.find((b) => b.id === state.activeShowcaseGalleryBikeId);
      const bulkAction = btn.getAttribute('data-gallery-bulk-action');
      if (!bike || !bulkAction) return;
      const galleryData = resolveShowcaseGalleryData(bike);
      const visibleList =
        state.showcaseGalleryFilter === 'all'
          ? galleryData.allPhotosSorted
          : galleryData.orderedBestShots;
      const selectedPhotos = visibleList.filter((p) => state.showcaseGallerySelectedIds.has(p.id));
      if (!selectedPhotos.length) return;

      if (bulkAction === 'date') {
        openBulkShowcaseDateEditor(bike, selectedPhotos);
      } else if (bulkAction === 'star') {
        await bulkSetShowcaseStar(bike, selectedPhotos.map((p) => p.id), true);
      } else if (bulkAction === 'unstar') {
        await bulkSetShowcaseStar(bike, selectedPhotos.map((p) => p.id), false);
      } else if (bulkAction === 'delete') {
        await deleteShowcasePhotos(bike, selectedPhotos, { exitSelectModeOnDone: true });
      }
    });
  });
  document.getElementById('showcase-gallery-upload-input')?.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    const bike = state.bikes.find((b) => b.id === state.activeShowcaseGalleryBikeId);
    if (bike && files.length > 0) {
      await uploadShowcaseGalleryPhotos(bike, files);
    }
  });
  appRoot.querySelectorAll('[data-jump-trip-from-showcase]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const tripId = btn.getAttribute('data-jump-trip-from-showcase');
      if (!tripId) return;
      state.activeNav = 'trips';
      state.activeTripId = tripId;
      state.activeTripDetailTab = 'memories';
      state.activeTripAlbumView = false;
      window.scrollTo({ top: 0, behavior: 'instant' });
      render();
    });
  });

  // 旅・お出かけ画面のイベント
  document.getElementById('trip-retry-sync-btn')?.addEventListener('click', async () => {
    await refreshAllData();
    if (!state.tripTableMissing) {
      showToast('旅ログテーブルを読み込みました', 'success');
    }
  });
  appRoot.querySelectorAll('[data-trip-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextFilter = btn.getAttribute('data-trip-filter') || 'all';
      state.tripFilterBikeId = nextFilter;
      state.justActivatedPillKey =
        nextFilter !== 'all' && nextFilter !== '__rental__' ? `trips:${nextFilter}` : null;
      render();
    });
  });
  appRoot.querySelectorAll('[data-action="add-trip"]').forEach((btn) => {
    btn.addEventListener('click', () => openTripEditor(null));
  });
  appRoot.querySelectorAll('[data-open-trip]').forEach((card) => {
    const open = () => {
      state.activeTripId = card.getAttribute('data-open-trip');
      state.activeTripDetailTab = 'memories';
      state.activeTripAlbumView = false;
      window.scrollTo({ top: 0, behavior: 'instant' });
      render();
    };
    card.addEventListener('click', open);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
  });
  appRoot.querySelectorAll('[data-trip-detail-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const raw = btn.getAttribute('data-trip-detail-tab');
      const next = raw === 'cost' ? 'cost' : raw === 'map' ? 'map' : 'memories';
      if (state.activeTripDetailTab === next) return;
      if (state.activeTripDetailTab === 'map') {
        tripMapController.stopTrace({ silent: true });
        tripMapModalController.stopTrace({ silent: true });
        state.tripMapTracePlaying = false;
        state.tripMapTracePaused = false;
        state.tripMapTapMode = null;
        state.tripMapAssignPhoto = null;
        state.tripMapInsertViaContext = null;
        state.tripMapEditingWaypointId = null;
        state.tripMapFocusedWaypointId = null;
        state.tripMapEditMode = false;
        state.tripMapFullscreenOpen = false;
        state.tripMapTerrainEnabled = false;
        state.tripMapFollowCamera = false;
        state.tripMapTraceIconOverride = null;
        state.tripMapAutoStartTrace = false;
      }
      state.activeTripDetailTab = next;
      render();
    });
  });

  // 旅マップタブのイベント（スタイル切替・拡大マップ開閉・ピン追加・未配置写真割当・並び替え/編集/削除・トレース再生）
  appRoot.querySelectorAll('[data-trip-map-style]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const styleId = btn.getAttribute('data-trip-map-style');
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (!trip || !styleId) return;
      const bike = state.bikes.find((b) => b.id === trip.bike_id) || null;
      const cur = getTripRouteData(trip, bike);
      if (cur.map_style === styleId) return;
      await saveTripRouteData(trip.id, { ...cur, map_style: styleId });
      state.tripMapFocusedWaypointId = null;
      tripMapController.closePopup({ silent: true });
      tripMapController.setMapStyle(styleId);
      if (state.tripMapFullscreenOpen) {
        tripMapModalController.setMapStyle(styleId);
      }
      render();
    });
  });
  appRoot.querySelector('[data-trip-map-open-fullscreen]')?.addEventListener('click', () => {
    state.tripMapTapMode = null;
    state.tripMapAssignPhoto = null;
    state.tripMapInsertViaContext = null;
    state.tripMapAutoStartTrace = false;
    state.tripMapFocusedWaypointId = null;
    state.tripMapTerrainEnabled = false;
    state.tripMapFollowCamera = false;
    state.tripMapTraceIconOverride = null;
    tripMapController.clearFocus({ fitBounds: true });
    state.tripMapFullscreenOpen = true;
    render();
  });
  appRoot.querySelector('[data-trip-map-close-fullscreen]')?.addEventListener('click', () => {
    tripMapModalController.setFollowCameraEnabled(false, { silent: true });
    tripMapModalController.stopTrace({ silent: true });
    state.tripMapTerrainEnabled = false;
    state.tripMapFollowCamera = false;
    state.tripMapTraceIconOverride = null;
    state.tripMapTracePlaying = false;
    state.tripMapTracePaused = false;
    state.tripMapTraceProgress = 0;
    state.tripMapTraceTraveledKm = 0;
    state.tripMapTraceTotalKm = 0;
    state.tripMapTapMode = null;
    state.tripMapAssignPhoto = null;
    state.tripMapInsertViaContext = null;
    state.tripMapAutoStartTrace = false;
    state.tripMapFullscreenOpen = false;
    render();
  });
  appRoot.querySelector('[data-trip-map-fs-fit]')?.addEventListener('click', () => {
    tripMapModalController.fitToRoute();
  });
  appRoot.querySelector('[data-trip-map-toggle-marker-mode]')?.addEventListener('click', (ev) => {
    const btn = ev.currentTarget;
    state.tripMapMarkerMode = state.tripMapMarkerMode === 'pin' ? 'photo' : 'pin';
    try {
      localStorage.setItem(TRIP_MAP_MARKER_MODE_KEY, state.tripMapMarkerMode);
    } catch {
      // ignore
    }
    tripMapModalController.setMarkerDisplayMode(state.tripMapMarkerMode);
    tripMapController.setMarkerDisplayMode(state.tripMapMarkerMode);
    if (btn) {
      const isPin = state.tripMapMarkerMode === 'pin';
      btn.classList.toggle('is-active', isPin);
      btn.setAttribute('aria-pressed', isPin ? 'true' : 'false');
      btn.textContent = isPin ? '📍 ピン' : '🖼️ 写真';
    }
  });
  appRoot.querySelectorAll('[data-trip-map-toggle-follow]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextFollow = !state.tripMapFollowCamera;
      state.tripMapFollowCamera = tripMapModalController.setFollowCameraEnabled(nextFollow, {
        silent: true,
      });
      syncTripMapFollowButtonUi(state.tripMapFollowCamera);
    });
  });
  appRoot.querySelector('[data-trip-map-toggle-terrain]')?.addEventListener('click', (ev) => {
    const btn = ev.currentTarget;
    const nextEnabled = !state.tripMapTerrainEnabled;
    const applied = tripMapModalController.setTerrainEnabled(nextEnabled);
    state.tripMapTerrainEnabled = Boolean(applied);
    syncTripMapTerrainButtonUi(state.tripMapTerrainEnabled, btn);
  });
  appRoot.querySelector('[data-trip-map-toggle-numbers]')?.addEventListener('click', (ev) => {
    const btn = ev.currentTarget;
    state.tripMapShowNumbers = !(state.tripMapShowNumbers !== false);
    try {
      localStorage.setItem(TRIP_MAP_SHOW_NUMBERS_KEY, state.tripMapShowNumbers ? '1' : '0');
    } catch {
      // ignore
    }
    const hideNumbers = !state.tripMapShowNumbers;
    document.getElementById('trip-route-map-fullscreen-canvas')?.classList.toggle('is-numbers-hidden', hideNumbers);
    document.getElementById('trip-route-map-canvas')?.classList.toggle('is-numbers-hidden', hideNumbers);
    if (btn) {
      btn.classList.toggle('is-active', state.tripMapShowNumbers);
      btn.setAttribute('aria-pressed', state.tripMapShowNumbers ? 'true' : 'false');
      btn.textContent = state.tripMapShowNumbers ? '番号 ON' : '番号 OFF';
    }
  });
  document.getElementById('trip-map-retry-btn')?.addEventListener('click', () => {
    const mapEl = document.getElementById('trip-route-map-canvas');
    if (mapEl) mountActiveTripRouteMap(mapEl);
  });
  document.getElementById('trip-map-fs-retry-btn')?.addEventListener('click', () => {
    const mapEl = document.getElementById('trip-route-map-fullscreen-canvas');
    if (mapEl) mountFullscreenTripRouteMap(mapEl);
  });
  appRoot.querySelector('[data-trip-map-toggle-edit]')?.addEventListener('click', () => {
    state.tripMapEditMode = !state.tripMapEditMode;
    state.tripMapFocusedWaypointId = null;
    tripMapController.clearFocus({ fitBounds: true });
    if (!state.tripMapEditMode) {
      state.tripMapEditingWaypointId = null;
      state.tripMapInsertViaContext = null;
      if (
        state.tripMapTapMode === 'spot' ||
        state.tripMapTapMode === 'via' ||
        state.tripMapTapMode === 'insert-via'
      ) {
        state.tripMapTapMode = null;
      }
    }
    render();
  });
  appRoot.querySelectorAll('[data-trip-map-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-trip-map-mode');
      state.tripMapAssignPhoto = null;
      state.tripMapInsertViaContext = null;
      state.tripMapTapMode = mode || 'spot';
      state.tripMapTerrainEnabled = false;
      state.tripMapFollowCamera = false;
      state.tripMapTraceIconOverride = null;
      state.tripMapFullscreenOpen = true;
      render();
    });
  });
  appRoot.querySelector('[data-trip-map-cancel-mode]')?.addEventListener('click', () => {
    state.tripMapTapMode = null;
    state.tripMapAssignPhoto = null;
    state.tripMapInsertViaContext = null;
    state.tripMapTerrainEnabled = false;
    state.tripMapFollowCamera = false;
    state.tripMapTraceIconOverride = null;
    state.tripMapFullscreenOpen = false;
    render();
  });
  appRoot.querySelectorAll('[data-trip-map-open-photo-assign]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const photoId = btn.getAttribute('data-trip-map-open-photo-assign') || '';
      const photoLabel = btn.getAttribute('data-photo-label') || '写真';
      const photoTaken = btn.getAttribute('data-photo-taken') || '';
      const photoUrl = btn.getAttribute('data-photo-url') || '';
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (!trip || !photoId) return;

      // すでにこの写真の地図配置モード中ならキャンセル
      if (state.tripMapTapMode === 'assign-photo' && state.tripMapAssignPhoto?.photoId === photoId) {
        state.tripMapTapMode = null;
        state.tripMapAssignPhoto = null;
        tripMapController.setTapMode(null);
        render();
        return;
      }

      const bike = state.bikes.find((b) => b.id === trip.bike_id) || null;
      const curRoute = getTripRouteData(trip, bike);
      modals.openUnplacedPhotoAssignModal({
        photo: { photoId, label: photoLabel, takenAt: photoTaken, url: photoUrl },
        waypoints: curRoute.waypoints,
        onAttachToWaypoint: async (wpId) => {
          const latestTrip = state.tripLogs.find((t) => t.id === trip.id);
          if (!latestTrip) return;
          const latestBike = state.bikes.find((b) => b.id === latestTrip.bike_id) || null;
          const latestRoute = getTripRouteData(latestTrip, latestBike);
          const targetWp = latestRoute.waypoints.find((w) => w.id === wpId);
          const nextRoute = attachPhotoToWaypoint(latestRoute, wpId, photoId, {
            bike: latestBike,
          });
          await saveTripRouteData(trip.id, nextRoute, {
            silentToast: `「${targetWp?.label || 'スポット'}」に写真を紐付けました`,
          });
          render();
        },
        onPickOnMap: () => {
          state.tripMapTapMode = 'assign-photo';
          state.tripMapAssignPhoto = {
            photoId,
            label: photoLabel,
            takenAt: photoTaken,
          };
          state.tripMapInsertViaContext = null;
          state.tripMapTerrainEnabled = false;
          state.tripMapFollowCamera = false;
          state.tripMapTraceIconOverride = null;
          state.tripMapFullscreenOpen = true;
          render();
        },
        onImportUrl: () => {
          modals.openGoogleMapsImportModal({
            tripTitle: trip.title,
            forPhotoLabel: photoLabel,
            onResolveUrl: invokeResolveMapsUrl,
            onConfirm: async ({ waypoints: importedWps }) => {
              const pt = importedWps?.[0];
              if (!pt) return;
              await addTripWaypoints(
                trip.id,
                [
                  {
                    lat: pt.lat,
                    lng: pt.lng,
                    label: photoLabel && !/^写真\s*\d*$/.test(photoLabel) ? photoLabel : pt.label || '写真スポット',
                    kind: 'spot',
                    photo_id: photoId,
                    photo_ids: [photoId],
                    taken_at: photoTaken,
                    source: 'gmaps_place',
                  },
                ],
                { toastMessage: 'URLの位置を写真へ設定しました' }
              );
              render();
            },
          });
        },
      });
    });
  });

  // スポットから写真の紐付けを解除して「未配置」に戻す（思い出の元写真は絶対に消さない）
  appRoot.querySelectorAll('[data-trip-map-detach-photo]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const photoId = btn.getAttribute('data-trip-map-detach-photo') || '';
      const wpId = btn.getAttribute('data-wp-id') || '';
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (!trip || !photoId || !wpId) return;
      const bike = state.bikes.find((b) => b.id === trip.bike_id) || null;
      const nextRoute = detachPhotoFromWaypoint(getTripRouteData(trip, bike), wpId, photoId, {
        bike,
      });
      await saveTripRouteData(trip.id, nextRoute, {
        silentToast: '写真を未配置に戻しました（思い出の写真は残ります）',
      });
      render();
    });
  });
  appRoot.querySelectorAll('[data-trip-map-focus-wp]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.tripMapEditMode) return;
      const wpId = btn.getAttribute('data-trip-map-focus-wp');
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (!trip || !wpId) return;
      const bike = state.bikes.find((b) => b.id === trip.bike_id) || null;
      const wp = getTripRouteData(trip, bike).waypoints.find((w) => w.id === wpId);
      if (!wp) return;

      // 同じ地点カードを再タップしたらポップアップを閉じて全体表示へ戻す
      if (state.tripMapFocusedWaypointId === wpId) {
        state.tripMapFocusedWaypointId = null;
        syncTripMapFocusedCardUI(null);
        tripMapController.clearFocus({ fitBounds: true });
        return;
      }

      state.tripMapFocusedWaypointId = wpId;
      syncTripMapFocusedCardUI(wpId);
      tripMapController.focusWaypoint(wp, { openPopup: true });
    });
  });
  // ルート地点一覧の ≡ ドラッグハンドルによる並べ替え（ヒステリシス判定＋iOS風仮入れ替わりスライドアニメーション）
  appRoot.querySelectorAll('[data-trip-map-drag-handle]').forEach((handle) => {
    handle.addEventListener('pointerdown', (ev) => {
      if (ev.button !== undefined && ev.button !== 0) return;
      const wpId = handle.getAttribute('data-trip-map-drag-handle');
      const card = handle.closest('[data-trip-map-wp-card]');
      const listEl = card?.closest('.trip-map-wp-list');
      if (!wpId || !card || !listEl) return;

      const cards = Array.from(listEl.querySelectorAll('[data-trip-map-wp-card]'));
      const fromIdx = cards.indexOf(card);
      if (fromIdx < 0 || cards.length < 2) return;

      ev.preventDefault();
      try {
        handle.setPointerCapture(ev.pointerId);
      } catch {
        // ignore
      }

      const startY = ev.clientY;
      const cardRects = cards.map((el) => {
        const r = el.getBoundingClientRect();
        return { el, top: r.top, bottom: r.bottom, height: r.height, mid: (r.top + r.bottom) / 2 };
      });
      const draggedRect = cardRects[fromIdx];
      // 隣接カード間のピッチ（カード高さ＋ギャップ＋通過点差し込み行）を実測
      const slotStep =
        cardRects.length >= 2
          ? Math.max(draggedRect.height + 6, Math.round(cardRects[1].top - cardRects[0].top))
          : draggedRect.height + 8;
      // 境界でのガタつき防止ヒステリシス（カード高さの約18% または 12px）
      const hysteresis = Math.max(12, Math.round(draggedRect.height * 0.18));

      let targetIdx = fromIdx;

      card.classList.add('is-dragging');
      listEl.classList.add('is-reordering');

      const applySiblingShifts = (nextTarget) => {
        for (let i = 0; i < cards.length; i += 1) {
          if (i === fromIdx) continue;
          const el = cards[i];
          if (nextTarget > fromIdx && i > fromIdx && i <= nextTarget) {
            el.style.transform = `translate3d(0, ${-slotStep}px, 0)`;
          } else if (nextTarget < fromIdx && i >= nextTarget && i < fromIdx) {
            el.style.transform = `translate3d(0, ${slotStep}px, 0)`;
          } else {
            el.style.transform = '';
          }
        }
      };

      const onMove = (moveEv) => {
        moveEv.preventDefault();
        const dy = moveEv.clientY - startY;
        card.style.transform = `translate3d(0, ${dy}px, 0) scale(1.02)`;

        const dragCenterY = draggedRect.mid + dy;
        let nextTarget = targetIdx;

        // 下方向：次のカードの中心＋ヒステリシスを超えたときだけ繰り下げ
        while (
          nextTarget < cardRects.length - 1 &&
          dragCenterY > cardRects[nextTarget + 1].mid + hysteresis
        ) {
          nextTarget += 1;
        }
        // 上方向：前のカードの中心−ヒステリシスを超えたときだけ繰り上げ
        while (
          nextTarget > 0 &&
          dragCenterY < cardRects[nextTarget - 1].mid - hysteresis
        ) {
          nextTarget -= 1;
        }

        if (nextTarget !== targetIdx) {
          targetIdx = nextTarget;
          applySiblingShifts(targetIdx);
        }
      };

      const finish = async (cancelled) => {
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('pointerup', onUp);
        handle.removeEventListener('pointercancel', onCancel);
        try {
          if (handle.hasPointerCapture?.(ev.pointerId)) {
            handle.releasePointerCapture(ev.pointerId);
          }
        } catch {
          // ignore
        }

        if (cancelled || targetIdx === fromIdx) {
          // キャンセル時は滑らかに元の位置へ戻す
          card.classList.remove('is-dragging');
          card.style.transform = '';
          for (let i = 0; i < cards.length; i += 1) {
            cards[i].style.transform = '';
          }
          listEl.classList.remove('is-reordering');
          return;
        }

        // ドロップ確定時はチラつきなく即座にトランジション無効化して正規順へ着地
        listEl.classList.add('is-no-transition');
        card.classList.remove('is-dragging');
        for (let i = 0; i < cards.length; i += 1) {
          cards[i].style.transform = '';
        }
        listEl.classList.remove('is-reordering');

        const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
        if (!trip) return;
        const bike = state.bikes.find((b) => b.id === trip.bike_id) || null;
        const cur = getTripRouteData(trip, bike);
        const list = [...cur.waypoints];
        if (fromIdx >= list.length || targetIdx >= list.length) return;
        const [moved] = list.splice(fromIdx, 1);
        list.splice(targetIdx, 0, moved);
        const reindexed = list.map((w, i) => ({ ...w, order: i }));
        const nextRoute = markRouteDirtyKeepingGeoJson(
          cur,
          { waypoints: reindexed },
          { bike }
        );
        await saveTripRouteData(trip.id, nextRoute);
        render();
      };

      const onUp = () => finish(false);
      const onCancel = () => finish(true);

      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('pointerup', onUp);
      handle.addEventListener('pointercancel', onCancel);
    });
  });

  // 「＋ 通過点を差し込む」：拡大マップを通過点差し込みモードで開き、前後2地点にフォーカスしてタップ位置へ挿入
  appRoot.querySelectorAll('[data-trip-map-insert-via]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const insertAt = Number(btn.getAttribute('data-trip-map-insert-via'));
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (!trip || !Number.isInteger(insertAt)) return;
      const bike = state.bikes.find((b) => b.id === trip.bike_id) || null;
      const cur = getTripRouteData(trip, bike);
      const prev = cur.waypoints[insertAt - 1];
      const next = cur.waypoints[insertAt];
      if (!prev || !next) return;
      state.tripMapAssignPhoto = null;
      state.tripMapInsertViaContext = { insertAt, prevWp: prev, nextWp: next };
      state.tripMapTapMode = 'insert-via';
      state.tripMapTerrainEnabled = false;
      state.tripMapFollowCamera = false;
      state.tripMapTraceIconOverride = null;
      state.tripMapFullscreenOpen = true;
      render();
    });
  });
  appRoot.querySelectorAll('[data-trip-map-edit-wp]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tripMapEditingWaypointId = btn.getAttribute('data-trip-map-edit-wp') || null;
      render();
    });
  });
  appRoot.querySelectorAll('[data-trip-map-wp-cancel]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tripMapEditingWaypointId = null;
      render();
    });
  });
  appRoot.querySelectorAll('[data-trip-map-wp-edit-form]').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const wpId = form.getAttribute('data-trip-map-wp-edit-form');
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (!trip || !wpId) return;
      const bike = state.bikes.find((b) => b.id === trip.bike_id) || null;
      const cur = getTripRouteData(trip, bike);
      const fd = new FormData(form);
      const label = String(fd.get('label') || '').trim().slice(0, 80);
      const memo = String(fd.get('memo') || '').trim().slice(0, 300);
      const kind = String(fd.get('kind') || 'spot') === 'via' ? 'via' : 'spot';
      const nextWaypoints = cur.waypoints.map((w) =>
        w.id === wpId ? { ...w, label, memo, kind } : w
      );
      state.tripMapEditingWaypointId = null;
      await saveTripRouteData(
        trip.id,
        { ...cur, waypoints: nextWaypoints },
        { silentToast: '地点情報を更新しました' }
      );
      render();
    });
  });
  appRoot.querySelectorAll('[data-trip-map-duplicate-wp]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const wpId = btn.getAttribute('data-trip-map-duplicate-wp');
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (!trip || !wpId) return;
      const bike = state.bikes.find((b) => b.id === trip.bike_id) || null;
      const cur = getTripRouteData(trip, bike);
      const nextRoute = duplicateWaypointInRoute(cur, wpId, { bike });
      state.tripMapEditingWaypointId = null;
      await saveTripRouteData(trip.id, nextRoute, {
        silentToast: '末尾に複製しました',
      });
      render();
    });
  });
  appRoot.querySelectorAll('[data-trip-map-delete-wp]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const wpId = btn.getAttribute('data-trip-map-delete-wp');
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (!trip || !wpId) return;
      const bike = state.bikes.find((b) => b.id === trip.bike_id) || null;
      const cur = getTripRouteData(trip, bike);
      const nextWaypoints = cur.waypoints
        .filter((w) => w.id !== wpId)
        .map((w, i) => ({ ...w, order: i }));
      if (state.tripMapEditingWaypointId === wpId) state.tripMapEditingWaypointId = null;
      const nextRoute = markRouteDirtyKeepingGeoJson(
        cur,
        { waypoints: nextWaypoints },
        { bike }
      );
      await saveTripRouteData(
        trip.id,
        nextRoute,
        { silentToast: 'ピンを削除しました（写真データは残ります）' }
      );
      render();
    });
  });

  // トレース再生コントロール（拡大マップモーダル内）
  document.getElementById('trip-map-fs-play-btn')?.addEventListener('click', () => {
    const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
    const bike = trip ? state.bikes.find((b) => b.id === trip.bike_id) || null : null;
    const activeRoute = trip ? getTripRouteData(trip, bike) : null;
    state.tripMapTapMode = null;
    state.tripMapAssignPhoto = null;
    state.tripMapInsertViaContext = null;
    state.tripMapTracePlaying = true;
    state.tripMapTracePaused = false;
    state.tripMapTraceProgress = 0;
    state.tripMapTraceTraveledKm = 0;
    render();
    requestAnimationFrame(() => {
      const started = tripMapModalController.startTrace({
        speed: state.tripMapTraceSpeed,
        pauseAtSpots: state.tripMapTracePauseAtSpots,
        followCamera: state.tripMapFollowCamera,
        iconProfile: state.tripMapTraceIconOverride || activeRoute?.route_profile || null,
      });
      if (!started) {
        state.tripMapTracePlaying = false;
        showToast('再生するには地図の読み込み完了と2地点以上のピンが必要です', 'warn');
        render();
      }
    });
  });
  document.getElementById('trip-map-trace-pause-btn')?.addEventListener('click', () => {
    if (state.tripMapTraceProgress >= 1) {
      tripMapModalController.restartTrace();
    } else {
      tripMapModalController.togglePauseTrace();
    }
  });
  document.getElementById('trip-map-trace-restart-btn')?.addEventListener('click', () => {
    tripMapModalController.restartTrace();
  });
  document.getElementById('trip-map-trace-stop-btn')?.addEventListener('click', () => {
    tripMapModalController.stopTrace({ silent: true });
    state.tripMapTracePlaying = false;
    state.tripMapTracePaused = false;
    state.tripMapTraceProgress = 0;
    state.tripMapTraceTraveledKm = 0;
    state.tripMapTraceTotalKm = 0;
    state.tripMapAutoStartTrace = false;
    updateTripTraceSpotPopupDom(null);
    render();
  });
  appRoot.querySelectorAll('[data-trip-map-speed]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sp = Number(btn.getAttribute('data-trip-map-speed')) || 1;
      state.tripMapTraceSpeed = [0.5, 1, 2].includes(sp) ? sp : 1;
      tripMapModalController.setTraceSpeed(state.tripMapTraceSpeed);
      appRoot.querySelectorAll('[data-trip-map-speed]').forEach((el) => {
        el.classList.toggle('is-active', Number(el.getAttribute('data-trip-map-speed')) === state.tripMapTraceSpeed);
      });
    });
  });
  appRoot.querySelectorAll('[data-trip-map-icon-profile]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextProfile = btn.getAttribute('data-trip-map-icon-profile');
      if (!['motorcycle', 'motor_scooter', 'auto'].includes(nextProfile)) return;
      state.tripMapTraceIconOverride = nextProfile;
      tripMapModalController.setVehicleIconProfile(nextProfile);
      appRoot.querySelectorAll('[data-trip-map-icon-profile]').forEach((el) => {
        const active = el.getAttribute('data-trip-map-icon-profile') === nextProfile;
        el.classList.toggle('is-active', active);
        el.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    });
  });
  document.getElementById('trip-map-trace-seek')?.addEventListener('input', (e) => {
    const val = Number(e.target.value) || 0;
    tripMapModalController.seekTrace(val / 1000);
  });
  document.getElementById('trip-map-trace-pause-spots')?.addEventListener('change', (e) => {
    state.tripMapTracePauseAtSpots = Boolean(e.target.checked);
    tripMapModalController.setPauseAtSpots(state.tripMapTracePauseAtSpots);
  });

  // Google マップ URL 取込（ルート一括／スポット単体）
  const invokeResolveMapsUrl = (url) =>
    invokeTripEdgeFunction(
      'resolve-maps-url',
      { url },
      {
        supabaseUrl: APP_CONFIG.SUPABASE_URL,
        anonKey: APP_CONFIG.SUPABASE_ANON_KEY,
        getClient: () => (repo.isSupabase() ? getSupabaseClient() : Promise.resolve(null)),
      }
    );

  appRoot.querySelector('[data-trip-map-import-gmaps]')?.addEventListener('click', () => {
    const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
    if (!trip) return;
    const bike = state.bikes.find((b) => b.id === trip.bike_id) || null;
    const cur = getTripRouteData(trip, bike);
    modals.openGoogleMapsImportModal({
      tripTitle: trip.title,
      existingCount: cur.waypoints.length,
      onResolveUrl: invokeResolveMapsUrl,
      onConfirm: async ({ mode, waypoints: importedWps }) => {
        if (!Array.isArray(importedWps) || importedWps.length === 0) return;
        if (mode === 'replace') {
          const nextRoute = addWaypointsToRoute(
            { ...cur, waypoints: [], route_geojson: null, route_distance_km: null, route_duration_min: null, route_dirty: true },
            importedWps,
            { bike, clearRouteGeojson: true }
          );
          await saveTripRouteData(trip.id, nextRoute, {
            silentToast: `Googleマップから ${importedWps.length} 地点で上書きしました`,
          });
        } else {
          await addTripWaypoints(trip.id, importedWps, {
            toastMessage: `Googleマップから ${importedWps.length} 地点を追加しました`,
          });
        }
        render();
      },
    });
  });

  // 未配置の写真に Google マップ URL で場所を設定
  appRoot.querySelectorAll('[data-trip-map-assign-photo-url]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const photoId = btn.getAttribute('data-trip-map-assign-photo-url') || '';
      const photoLabel = btn.getAttribute('data-photo-label') || '写真';
      const photoTaken = btn.getAttribute('data-photo-taken') || '';
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (!trip || !photoId) return;
      modals.openGoogleMapsImportModal({
        tripTitle: trip.title,
        forPhotoLabel: photoLabel,
        onResolveUrl: invokeResolveMapsUrl,
        onConfirm: async ({ waypoints: importedWps }) => {
          const pt = importedWps?.[0];
          if (!pt) return;
          await addTripWaypoints(
            trip.id,
            [
              {
                lat: pt.lat,
                lng: pt.lng,
                label: photoLabel && photoLabel !== '写真' ? photoLabel : pt.label || '写真スポット',
                kind: 'spot',
                photo_id: photoId,
                taken_at: photoTaken,
                source: 'gmaps_place',
              },
            ],
            { toastMessage: 'URLの位置を写真へ設定しました' }
          );
          render();
        },
      });
    });
  });

  // ルート計算プロファイル切替＆高速回避トグル（API は叩かず前回の道路沿い線を維持したまま未計算状態にする）
  appRoot.querySelectorAll('[data-trip-map-profile]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const nextProfile = btn.getAttribute('data-trip-map-profile');
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (!trip || !nextProfile) return;
      const bike = state.bikes.find((b) => b.id === trip.bike_id) || null;
      const cur = getTripRouteData(trip, bike);
      if (cur.route_profile === nextProfile) return;
      const nextRoute = markRouteDirtyKeepingGeoJson(
        cur,
        { route_profile: nextProfile },
        { bike }
      );
      await saveTripRouteData(trip.id, nextRoute);
      render();
    });
  });
  document.getElementById('trip-map-avoid-highways')?.addEventListener('change', async (e) => {
    const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
    if (!trip) return;
    const bike = state.bikes.find((b) => b.id === trip.bike_id) || null;
    const cur = getTripRouteData(trip, bike);
    const nextRoute = markRouteDirtyKeepingGeoJson(
      cur,
      { avoid_highways: Boolean(e.target.checked) },
      { bike }
    );
    await saveTripRouteData(trip.id, nextRoute);
    render();
  });

  // 「ルートを再計算」ボタン（明示押下時のみ Edge Function compute-route を実行し、結果をキャッシュ保存）
  document.getElementById('trip-map-recompute-btn')?.addEventListener('click', async () => {
    if (state.tripMapComputingRoute) return;
    const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
    if (!trip) return;
    const bike = state.bikes.find((b) => b.id === trip.bike_id) || null;
    const cur = getTripRouteData(trip, bike);
    if (cur.waypoints.length < 2) {
      showToast('ルート計算には 2 地点以上のピンが必要です', 'warn');
      return;
    }

    state.tripMapComputingRoute = true;
    render();
    try {
      const result = await invokeTripEdgeFunction(
        'compute-route',
        {
          locations: cur.waypoints.map((w) => ({
            lat: w.lat,
            lng: w.lng,
            kind: w.kind,
          })),
          costing: cur.route_profile || 'motorcycle',
          avoid_highways: Boolean(cur.avoid_highways),
        },
        {
          supabaseUrl: APP_CONFIG.SUPABASE_URL,
          anonKey: APP_CONFIG.SUPABASE_ANON_KEY,
          getClient: () => (repo.isSupabase() ? getSupabaseClient() : Promise.resolve(null)),
        }
      );

      if (!result?.ok || !result?.route_geojson) {
        showToast(
          result?.message ||
            '道路沿いルートを計算できませんでした。直線ルートのまま編集・再生できます。',
          'warn'
        );
        return;
      }

      const resolvedProfile = result.route_profile || cur.route_profile;
      const resolvedAvoid =
        typeof result.avoid_highways === 'boolean' ? result.avoid_highways : cur.avoid_highways;
      await saveTripRouteData(
        trip.id,
        {
          ...cur,
          route_geojson: result.route_geojson,
          route_distance_km: result.route_distance_km ?? null,
          route_duration_min: result.route_duration_min ?? null,
          route_profile: resolvedProfile,
          avoid_highways: resolvedAvoid,
          computed_profile: resolvedProfile,
          computed_avoid_highways: resolvedAvoid,
          computed_waypoints_sig: computeWaypointsSignature(cur.waypoints),
          route_dirty: false,
        },
        { silentToast: '道路沿いルートを計算して保存しました' }
      );
    } finally {
      state.tripMapComputingRoute = false;
      render();
    }
  });
  appRoot.querySelectorAll('[data-open-trip-album-page]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTripAlbumView = true;
      window.scrollTo({ top: 0, behavior: 'instant' });
      render();
    });
  });
  appRoot.querySelectorAll('[data-action="close-trip-album-page"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTripAlbumView = false;
      window.scrollTo({ top: 0, behavior: 'instant' });
      render();
    });
  });
  appRoot.querySelectorAll('[data-trip-members-details]').forEach((detailsEl) => {
    detailsEl.addEventListener('toggle', () => {
      const tid = detailsEl.getAttribute('data-trip-members-details');
      if (!tid) return;
      if (detailsEl.open) {
        state.tripMembersExpandedIds.add(tid);
      } else {
        state.tripMembersExpandedIds.delete(tid);
      }
    });
  });
  appRoot.querySelectorAll('[data-respond-trip-invite]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const tripId = btn.getAttribute('data-respond-trip-invite');
      const accept = btn.getAttribute('data-invite-accept') === '1';
      if (!tripId) return;
      if (!accept && !confirm('この旅への招待を辞退しますか？')) return;
      btn.disabled = true;
      try {
        await repo.respondTripInvitation(tripId, accept);
        await refreshAllData({ silent: true });
        if (accept && state.tripLogs.some((t) => String(t.id) === String(tripId))) {
          state.activeTripId = tripId;
          state.activeTripDetailTab = 'memories';
          showToast('旅への招待を承諾して参加しました！', 'success');
        } else if (accept) {
          showToast('旅への招待を承諾しました', 'success');
        } else {
          showToast('旅への招待を辞退しました');
        }
        render();
      } catch (err) {
        btn.disabled = false;
        showToast(`招待への返答に失敗しました: ${err.message}`, 'error');
      }
    });
  });
  appRoot.querySelectorAll('[data-action="share-trip"]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (trip) openTripShareEditor(trip);
    });
  });
  appRoot.querySelectorAll('[data-action="join-shared-trip"]').forEach((btn) => {
    btn.addEventListener('click', () => openJoinSharedTripEditor());
  });
  appRoot.querySelectorAll('[data-action="close-trip-detail"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTripId = null;
      state.activeTripAlbumView = false;
      render();
    });
  });
  appRoot.querySelectorAll('[data-edit-trip]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const trip = state.tripLogs.find((t) => t.id === btn.getAttribute('data-edit-trip'));
      if (trip) openTripEditor(trip);
    });
  });
  appRoot.querySelectorAll('[data-edit-trip-cost-total]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (!trip) return;
      const rawType = btn.getAttribute('data-edit-trip-cost-total');
      const expType =
        rawType === 'fuel' || rawType === 'parking' || rawType === 'rental' ? rawType : 'toll';
      openTripCostTotalEditor(trip, expType);
    });
  });
  appRoot.querySelectorAll('[data-clear-trip-cost-override]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (!trip) return;
      const rawType = btn.getAttribute('data-clear-trip-cost-override');
      const expType =
        rawType === 'fuel' || rawType === 'parking' || rawType === 'rental' ? rawType : 'toll';
      clearTripCostOverride(trip.id, expType);
    });
  });
  appRoot.querySelectorAll('[data-trip-expenses-collapse]').forEach((detailsEl) => {
    detailsEl.addEventListener('toggle', () => {
      const tid = detailsEl.getAttribute('data-trip-expenses-collapse');
      if (!tid) return;
      if (detailsEl.open) {
        state.tripExpensesExpandedIds.add(tid);
      } else {
        state.tripExpensesExpandedIds.delete(tid);
      }
    });
  });
  appRoot.querySelectorAll('[data-trip-cost-subtab]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const next = btn.getAttribute('data-trip-cost-subtab');
      if (next === 'summary' || next === 'records' || next === 'split') {
        state.tripCostSubTab = next;
        render();
      }
    });
  });
  appRoot.querySelectorAll('[data-toggle-trip-summary-group]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const groupId = btn.getAttribute('data-toggle-trip-summary-group');
      if (!groupId) return;
      if (state.tripSummaryExpandedGroups.has(groupId)) {
        state.tripSummaryExpandedGroups.delete(groupId);
      } else {
        state.tripSummaryExpandedGroups.add(groupId);
      }
      render();
    });
  });
  appRoot.querySelectorAll('[data-goto-trip-quick-cat]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      state.tripQuickCategory = normalizeTripExpenseType(btn.getAttribute('data-goto-trip-quick-cat'));
      state.tripCostSubTab = 'records';
      render();
    });
  });
  appRoot.querySelectorAll('[data-select-trip-quick-cat]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      state.tripQuickCategory = normalizeTripExpenseType(btn.getAttribute('data-select-trip-quick-cat'));
      render();
    });
  });
  appRoot.querySelectorAll('[data-quick-add-trip-expense]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (!trip) return;
      const catId = normalizeTripExpenseType(btn.getAttribute('data-quick-add-trip-expense'));
      const amount = Number(btn.getAttribute('data-quick-amount'));
      if (!Number.isFinite(amount) || amount < 0) return;
      await quickAddTripExpense(trip, catId, amount);
    });
  });
  appRoot.querySelectorAll('[data-trip-split-add-form]').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (!trip) return;
      const input = form.querySelector('input[name="member_name"]');
      const name = String(input?.value || '').trim();
      if (!name) {
        showToast('メンバー名を入力してください', 'warn');
        return;
      }
      await addTripSplitMember(trip, name);
    });
  });
  appRoot.querySelectorAll('[data-quick-add-split-member]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      const name = String(btn.getAttribute('data-quick-add-split-member') || '').trim();
      if (trip && name) await addTripSplitMember(trip, name);
    });
  });
  appRoot.querySelectorAll('[data-remove-split-member]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      const memberId = btn.getAttribute('data-remove-split-member');
      if (trip && memberId) await removeTripSplitMember(trip, memberId);
    });
  });
  appRoot.querySelectorAll('[data-toggle-split-include]').forEach((cb) => {
    cb.addEventListener('change', async () => {
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      const kind = cb.getAttribute('data-toggle-split-include');
      if (!trip || (kind !== 'fuel' && kind !== 'rental')) return;
      await updateTripSplitConfig(trip, (cfg) => ({
        ...cfg,
        ...(kind === 'fuel' ? { include_fuel: cb.checked } : { include_rental: cb.checked }),
      }));
    });
  });
  appRoot.querySelectorAll('[data-select-split-payer]').forEach((sel) => {
    sel.addEventListener('change', async () => {
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      const kind = sel.getAttribute('data-select-split-payer');
      if (!trip || (kind !== 'fuel' && kind !== 'rental')) return;
      await updateTripSplitConfig(trip, (cfg) => ({
        ...cfg,
        ...(kind === 'fuel' ? { fuel_paid_by: sel.value } : { rental_paid_by: sel.value }),
      }));
    });
  });
  appRoot.querySelectorAll('[data-toggle-trip-settled]').forEach((cb) => {
    cb.addEventListener('change', async () => {
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      const key = cb.getAttribute('data-toggle-trip-settled');
      if (!trip || !key) return;
      await updateTripSplitConfig(trip, (cfg) => {
        const set = new Set(cfg.settled_keys || []);
        if (cb.checked) set.add(key);
        else set.delete(key);
        return { ...cfg, settled_keys: Array.from(set) };
      });
    });
  });
  appRoot.querySelectorAll('[data-copy-trip-settlement]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (trip) await copyTripSettlementText(trip);
    });
  });
  appRoot.querySelectorAll('[data-add-trip-expense]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (!trip) return;
      const expType = normalizeTripExpenseType(btn.getAttribute('data-add-trip-expense'));
      openTripExpenseEditor(trip, null, expType);
    });
  });
  appRoot.querySelectorAll('[data-edit-trip-expense]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (!trip) return;
      const expId = btn.getAttribute('data-edit-trip-expense');
      const { expenses } = splitTripSpotsAndExpenses(trip);
      const expense = expenses.find((item) => String(item.id) === String(expId));
      if (expense) openTripExpenseEditor(trip, expense);
    });
  });
  appRoot.querySelectorAll('[data-action="link-trip-fuel"]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (trip) openTripFuelLinkEditor(trip);
    });
  });
  appRoot.querySelectorAll('[data-unlink-trip-fuel]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      const fid = btn.getAttribute('data-unlink-trip-fuel');
      if (trip && fid) await unlinkOutOfRangeTripFuel(trip, fid);
    });
  });
  appRoot.querySelectorAll('[data-edit-trip-only-fuel]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (!trip) return;
      const tfId = btn.getAttribute('data-edit-trip-only-fuel');
      const { tripOnlyFuels } = splitTripSpotsAndExpenses(trip);
      const tf = tripOnlyFuels.find((item) => String(item.id) === String(tfId));
      if (tf) openEditTripOnlyFuelModal(trip, tf);
    });
  });
  appRoot.querySelectorAll('[data-action="add-trip-spot"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (trip) openTripSpotEditor(trip, null);
    });
  });
  appRoot.querySelectorAll('[data-edit-trip-spot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (!trip) return;
      const spotId = btn.getAttribute('data-edit-trip-spot');
      const { spots } = splitTripSpotsAndExpenses(trip);
      const spot = spots.find((s) => String(s.id) === String(spotId));
      if (spot) openTripSpotEditor(trip, spot);
    });
  });
  appRoot.querySelectorAll('[data-move-spot]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (!trip) return;
      const idx = Number(btn.getAttribute('data-move-spot'));
      const dir = Number(btn.getAttribute('data-move-dir'));
      await moveTripSpot(trip, idx, dir);
    });
  });
  appRoot.querySelectorAll('[data-add-trip-fuel]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const bikeId = btn.getAttribute('data-add-trip-fuel');
      const tripFuelDate = btn.getAttribute('data-trip-fuel-date') || '';
      const activeTrip = state.tripLogs.find((t) => t.id === state.activeTripId) || null;
      openAddFuelModal(bikeId, tripFuelDate, activeTrip);
    });
  });
  appRoot.querySelectorAll('[data-open-spot-lightbox]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const trip = state.tripLogs.find((t) => t.id === state.activeTripId);
      if (!trip) return;
      const spotId = btn.getAttribute('data-open-spot-lightbox');
      const targetPhotoIdx = Math.max(0, Number(btn.getAttribute('data-photo-index') || 0));
      const { spots } = splitTripSpotsAndExpenses(trip);
      const flatEntries = spots.flatMap((s) =>
        getSpotPhotoPaths(s).map((path, photoIndex) => ({
          spot: s,
          path,
          photoIndex,
        }))
      );
      if (flatEntries.length === 0) return;
      const resolvedMap = await repo.resolvePhotoUrls(flatEntries.map((e) => e.path));
      for (const [k, v] of resolvedMap.entries()) {
        state.photoUrlMap.set(k, v);
      }
      const resolvedEntries = flatEntries
        .map((e) => ({ ...e, url: getResolvedPhotoUrl(e.path) }))
        .filter((e) => Boolean(e.url));
      if (resolvedEntries.length === 0) return;
      const urls = resolvedEntries.map((e) => e.url);
      let startIdx = resolvedEntries.findIndex(
        (e) => String(e.spot.id) === String(spotId) && e.photoIndex === targetPhotoIdx
      );
      if (startIdx < 0) {
        startIdx = Math.max(
          0,
          resolvedEntries.findIndex((e) => String(e.spot.id) === String(spotId))
        );
      }
      const targetSpot = resolvedEntries[startIdx]?.spot;
      const spotTitlePart = targetSpot?.place_name ? `・${targetSpot.place_name}` : '';
      const spotAuthorPart = targetSpot
        ? ` by ${getProfileDisplay(targetSpot.author_id || trip.user_id, '', targetSpot.author_name).displayName}`
        : '';
      const caption = targetSpot
        ? `${trip.title}${spotTitlePart}${targetSpot.memo ? `（${targetSpot.memo}）` : ''}${spotAuthorPart}`
        : trip.title;
      lightbox.open(urls, startIdx, caption);
    });
  });

  // レンタル情報タブ ⇄ 旅・お出かけログ 自動連携アクション
  appRoot.querySelectorAll('[data-open-trip-from-rental]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tripId = btn.getAttribute('data-open-trip-from-rental');
      if (!tripId) return;
      state.activeNav = 'trips';
      state.activeTripId = tripId;
      window.scrollTo({ top: 0, behavior: 'instant' });
      render();
    });
  });
  appRoot.querySelectorAll('[data-action="create-trip-from-rental"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sessionId = btn.getAttribute('data-rental-session-id') || '';
      createTripFromActiveRental(sessionId);
    });
  });

  // 車両共有モーダル起動・招待コードで車両を追加
  appRoot.querySelectorAll('[data-share-bike]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const bikeId = btn.getAttribute('data-share-bike');
      const bike = state.bikes.find((b) => b.id === bikeId);
      if (bike) openBikeShareEditor(bike);
    });
  });
  appRoot.querySelectorAll('[data-action="join-shared-bike"]').forEach((btn) => {
    btn.addEventListener('click', () => openJoinSharedBikeEditor());
  });

  // 車両管理タブの「並び替え」ボタン（選択中の所有車両 / レンタル / 気になるを並び替え）
  appRoot.querySelectorAll('[data-action="sort-vehicles"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sortScope =
        state.bikesManageTab === 'rental' || state.bikesManageTab === 'wishlist'
          ? state.bikesManageTab
          : 'owned';
      openVehicleSortEditor(sortScope);
    });
  });

  // 車両管理タブの「所有車両 / レンタル / 気になる」切替
  appRoot.querySelectorAll('[data-manage-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTab = btn.getAttribute('data-manage-tab');
      state.bikesManageTab =
        nextTab === 'rental' || nextTab === 'wishlist' ? nextTab : 'owned';
      render();
    });
  });

  // 気になっている車両 → 所有車両へ移動（納車）
  appRoot.querySelectorAll('[data-move-wishlist-to-owned]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const bikeId = btn.getAttribute('data-move-wishlist-to-owned');
      const targetBike = state.bikes.find((b) => b.id === bikeId);
      if (targetBike) await moveWishlistBikeToOwned(targetBike);
    });
  });

  // 車両管理タブのバイク / 車 個別新規登録ボタン
  appRoot.querySelectorAll('[data-add-vehicle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const vType = btn.getAttribute('data-add-vehicle') === 'car' ? 'car' : 'bike';
      openBikeEditor(null, {
        defaultVehicleType: vType,
        defaultOwnershipType: state.bikesManageTab,
      });
    });
  });

  // 全体サマリー「愛車 / レンタル・代車」切替
  appRoot.querySelectorAll('[data-summary-ownership]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.summaryOwnershipTab =
        btn.getAttribute('data-summary-ownership') === 'rental' ? 'rental' : 'owned';
      state.summaryBikeFilterId = 'all';
      render();
    });
  });

  // サマリー「すべて（比較）/ 車両別サマリー」ピル＆比較行切替
  appRoot.querySelectorAll('[data-summary-bike-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextId = btn.getAttribute('data-summary-bike-filter') || 'all';
      state.summaryBikeFilterId = nextId;
      state.justActivatedPillKey = nextId !== 'all' ? `summary:${nextId}` : null;
      render();
    });
  });

  // サマリー車両別「期間」サブタブ切替
  appRoot.querySelectorAll('[data-summary-period]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = btn.getAttribute('data-summary-period');
      state.summaryPeriod = ['6m', '12m', 'all'].includes(p) ? p : 'all';
      render();
    });
  });

  // レンタル情報タブ：新規追加 / 各カードの編集 / 削除 / キャンセル
  appRoot.querySelectorAll('[data-action="add-rental-session"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.editingRentalSessionId = '__new__';
      render();
    });
  });
  appRoot.querySelectorAll('[data-edit-rental-session]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sid = btn.getAttribute('data-edit-rental-session');
      if (!sid) return;
      state.editingRentalSessionId = sid;
      render();
    });
  });
  document.getElementById('cancel-rental-info-edit-btn')?.addEventListener('click', () => {
    state.editingRentalSessionId = null;
    render();
  });
  appRoot.querySelectorAll('[data-delete-rental-session]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const sid = btn.getAttribute('data-delete-rental-session');
      const ctx = getActiveBikeAndStats();
      if (!sid || !ctx) return;
      if (!window.confirm('このレンタル情報を削除しますか？')) return;
      try {
        const curSessions = extractRentalSessions(ctx.bike.rental_info);
        const nextSessions = curSessions.filter((s) => s.id !== sid);
        const nextRentalInfo = {
          ...(ctx.bike.rental_info && typeof ctx.bike.rental_info === 'object'
            ? ctx.bike.rental_info
            : {}),
          sessions: nextSessions,
        };
        await applyBikeCarePatch(ctx.bike.id, { rental_info: nextRentalInfo });
        state.editingRentalSessionId = null;
        showToast('レンタル情報を削除しました');
        render();
      } catch (err) {
        showToast(`削除エラー: ${err.message}`, 'error');
      }
    });
  });

  // レンタル情報タブの編集フォーム（ODOで入力 / 走行距離で入力 2タブ切替＋同期間旅ログ自動同期）
  const rentalInfoForm = document.getElementById('rental-info-form');
  if (rentalInfoForm) {
    const odoPanel = document.getElementById('rental-distance-odo-panel');
    const manualPanel = document.getElementById('rental-distance-manual-panel');
    rentalInfoForm.querySelectorAll('input[name="rental_distance_mode"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        const isManual = radio.value === 'manual' && radio.checked;
        if (odoPanel) odoPanel.hidden = isManual;
        if (manualPanel) manualPanel.hidden = !isManual;
      });
    });
  }
  rentalInfoForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const ctx = getActiveBikeAndStats();
    if (!ctx) return;
    const btn = document.getElementById('rental-info-save-btn');
    const targetSessionId = rentalInfoForm.getAttribute('data-rental-session-id') || '__new__';
    const isNewSession = targetSessionId === '__new__';
    const fd = new FormData(rentalInfoForm);
    const startDate = String(fd.get('start_date') || '').trim();
    const endDate = String(fd.get('end_date') || '').trim();
    const distanceMode = String(fd.get('rental_distance_mode') || 'odo') === 'manual' ? 'manual' : 'odo';
    const startOdoRaw = fd.get('start_odo');
    const returnOdoRaw = fd.get('return_odo');
    const manualDistRaw = fd.get('manual_distance');
    const startOdo =
      distanceMode === 'odo' && startOdoRaw !== '' && startOdoRaw != null ? Number(startOdoRaw) : null;
    const returnOdo =
      distanceMode === 'odo' && returnOdoRaw !== '' && returnOdoRaw != null ? Number(returnOdoRaw) : null;
    const manualDistance =
      distanceMode === 'manual' && manualDistRaw !== '' && manualDistRaw != null
        ? Number(manualDistRaw)
        : null;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      showToast('利用開始日を入力してください', 'error');
      return;
    }
    if (endDate && endDate < startDate) {
      showToast('返却日は利用開始日以降を指定してください', 'error');
      return;
    }
    if (distanceMode === 'odo') {
      if (startOdo != null && (!Number.isFinite(startOdo) || startOdo < 0)) {
        showToast('レンタル ODO (km) は 0 以上の数値を入力してください', 'error');
        return;
      }
      if (returnOdo != null && (!Number.isFinite(returnOdo) || returnOdo < 0)) {
        showToast('返却 ODO (km) は 0 以上の数値を入力してください', 'error');
        return;
      }
      if (startOdo != null && returnOdo != null && returnOdo < startOdo) {
        showToast('返却 ODO はレンタル ODO 以上の値を入力してください', 'error');
        return;
      }
    } else if (manualDistance != null && (!Number.isFinite(manualDistance) || manualDistance < 0)) {
      showToast('走行距離 (km) は 0 以上の数値を入力してください', 'error');
      return;
    }

    const savedSession = {
      id: isNewSession
        ? `rs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        : targetSessionId,
      start_date: startDate,
      end_date: endDate,
      shop_name: String(fd.get('shop_name') || '').trim(),
      base_fee: fd.get('base_fee'),
      distance_mode: distanceMode,
      start_odo: startOdo,
      return_odo: returnOdo,
      manual_distance: manualDistance,
      memo: String(fd.get('memo') || '').trim(),
    };

    const existingSessions = extractRentalSessions(ctx.bike.rental_info);
    let nextSessions;
    if (isNewSession) {
      nextSessions = [savedSession, ...existingSessions];
    } else {
      const idx = existingSessions.findIndex((s) => s.id === targetSessionId);
      if (idx >= 0) {
        nextSessions = existingSessions.map((s) => (s.id === targetSessionId ? savedSession : s));
      } else {
        nextSessions = [savedSession, ...existingSessions];
      }
    }

    const rental_info = {
      ...(ctx.bike.rental_info && typeof ctx.bike.rental_info === 'object'
        ? ctx.bike.rental_info
        : {}),
      sessions: nextSessions,
    };

    if (btn) {
      btn.disabled = true;
      btn.textContent = '保存中...';
    }
    try {
      const prevLatestOdo = ctx.stats.latestOdometer;
      const updatedBike = await applyBikeCarePatch(ctx.bike.id, { rental_info });

      // 同期間の既存旅ログがあれば日程・ODOまたは走行距離を自動同期
      let syncedTripTitle = '';
      if (!state.tripTableMissing) {
        const matchedTrip = findMatchingTripForRental(updatedBike, savedSession);
        if (matchedTrip) {
          const tripPatch = {
            start_date: savedSession.start_date,
            end_date: savedSession.end_date || matchedTrip.end_date || savedSession.start_date,
          };
          if (distanceMode === 'odo') {
            if (savedSession.start_odo != null) tripPatch.start_odo = savedSession.start_odo;
            if (savedSession.return_odo != null) tripPatch.end_odo = savedSession.return_odo;
          } else if (manualDistance != null) {
            tripPatch.start_odo = null;
            tripPatch.end_odo = null;
            const parsedTripMeta = splitTripSpotsAndExpenses(matchedTrip);
            const nextSpots = combineTripMeta({
              ...parsedTripMeta,
              distanceMeta: {
                id: parsedTripMeta.distanceMeta?.id || 'trip-distance-meta',
                entry_type: 'distance_meta',
                distance_km: manualDistance,
              },
            });
            await repo.updateTripSpots(matchedTrip.id, nextSpots, []);
          }
          const syncedTrip = await repo.patchTripSync(matchedTrip.id, tripPatch);
          if (syncedTrip) {
            upsertById(state.tripLogs, syncedTrip);
            syncedTripTitle = syncedTrip.title || '旅ログ';
          }
        }
      }

      state.editingRentalSessionId = null;
      const maxSavedOdo = Math.max(startOdo ?? -1, returnOdo ?? -1);
      if (syncedTripTitle) {
        showToast(
          `レンタル情報を保存し、旅ログ「${syncedTripTitle}」の${distanceMode === 'manual' ? '走行距離' : 'ODO'}も自動同期しました`,
          'success'
        );
      } else if (isNewSession) {
        showToast('新しいレンタル情報を追加しました', 'success');
      } else if (!state.tripTableMissing && maxSavedOdo > prevLatestOdo) {
        showToast('レンタル情報を保存し車両ODOを更新しました', 'success');
      } else {
        showToast('レンタル情報を保存しました', 'success');
      }
      render();
    } catch (err) {
      showToast(`保存エラー: ${err.message}`, 'error');
      if (btn) {
        btn.disabled = false;
        btn.textContent = isNewSession ? 'レンタルを追加' : 'レンタル情報を保存';
      }
    }
  });

  // 追加・編集アクション
  appRoot.querySelectorAll('[data-action="add-bike"]').forEach((btn) =>
    btn.addEventListener('click', () =>
      openBikeEditor(null, { defaultOwnershipType: state.garageOwnershipTab })
    )
  );
  appRoot.querySelectorAll('[data-edit-bike]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const bike = state.bikes.find((b) => b.id === btn.getAttribute('data-edit-bike'));
      if (bike) openBikeEditor(bike);
    })
  );

  appRoot.querySelectorAll('[data-action="add-fuel"]').forEach((btn) =>
    btn.addEventListener('click', () => openAddFuelModal())
  );
  appRoot.querySelectorAll('[data-edit-fuel]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const log = state.fuelLogs.find((l) => l.id === btn.getAttribute('data-edit-fuel'));
      if (log) openEditFuelModal(log);
    })
  );

  appRoot.querySelectorAll('[data-action="add-maint"]').forEach((btn) =>
    btn.addEventListener('click', () => openAddMaintenanceModal())
  );
  appRoot.querySelectorAll('[data-edit-maint]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const log = state.maintenanceLogs.find((l) => l.id === btn.getAttribute('data-edit-maint'));
      if (log) openEditMaintenanceModal(log);
    })
  );

  // 緊急期限ストリップ -> メンテナンスの期限セクションへ移動
  appRoot.querySelector('[data-jump-deadlines]')?.addEventListener('click', () => {
    state.activeBikeTab = 'maintenance';
    render();
    setTimeout(() => {
      document.getElementById('deadlines-section')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  });

  // 前後タイヤ編集
  appRoot.querySelectorAll('[data-action="edit-tires"]').forEach((btn) =>
    btn.addEventListener('click', () => openTiresEditor())
  );

  // オイル仕様メモ（指定粘度・エレメント型番・規定量）任意登録・編集
  appRoot.querySelectorAll('[data-action="edit-oil-spec"]').forEach((btn) =>
    btn.addEventListener('click', () => openOilSpecEditor())
  );

  // ワイパーサイズ（消耗品トラッカー内）任意登録・編集
  appRoot.querySelectorAll('[data-action="edit-wiper-spec"]').forEach((btn) =>
    btn.addEventListener('click', () => openWiperSpecEditor())
  );

  // 折りたたみ状態（同一車両で編集保存した際に閉じないよう記憶）
  const customDetailsEl = document.getElementById('custom-trackers-details');
  customDetailsEl?.addEventListener('toggle', () => {
    state.openDetailsBikeId = state.activeBikeId;
    state.customTrackersOpen = customDetailsEl.open;
  });
  const tipsDetailsEl = document.getElementById('care-tips-details');
  tipsDetailsEl?.addEventListener('toggle', () => {
    state.openDetailsBikeId = state.activeBikeId;
    state.careTipsOpen = tipsDetailsEl.open;
  });

  // 自由追加消耗品トラッカー（追加・編集・おすすめ個別追加・おすすめ一括追加）
  appRoot.querySelectorAll('[data-action="add-tracker"]').forEach((btn) =>
    btn.addEventListener('click', () => openCustomTrackerEditor(null))
  );
  appRoot.querySelectorAll('[data-edit-tracker]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const ctx = getActiveBikeAndStats();
      const targetId = btn.getAttribute('data-edit-tracker');
      const trk = ctx?.bike.custom_trackers?.find((t) => t.id === targetId);
      if (trk) openCustomTrackerEditor(trk);
    })
  );
  appRoot.querySelectorAll('[data-add-rec-name]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const name = btn.getAttribute('data-add-rec-name');
      const km = Number(btn.getAttribute('data-add-rec-km')) || 5000;
      await addRecommendedTrackers([{ name, interval_km: km }]);
    })
  );
  appRoot.querySelectorAll('[data-action="add-all-rec-trackers"]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const ctx = getActiveBikeAndStats();
      if (!ctx) return;
      const rec = getBikeCareRecommendations(ctx.bike);
      await addRecommendedTrackers(rec.recommendedTrackers);
    })
  );

  // 保険・税金・点検の期限メモ（追加・編集）
  appRoot.querySelectorAll('[data-action="add-deadline"]').forEach((btn) =>
    btn.addEventListener('click', () => openDeadlineEditor(null))
  );
  appRoot.querySelectorAll('[data-edit-deadline]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const ctx = getActiveBikeAndStats();
      const targetId = btn.getAttribute('data-edit-deadline');
      const dl = ctx?.bike.deadlines?.find((d) => d.id === targetId);
      if (dl) openDeadlineEditor(dl);
    })
  );

  // 愛車カバー写真タップ -> フルスクリーン拡大
  appRoot.querySelectorAll('[data-zoom-bike-cover]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const bikeId = btn.getAttribute('data-zoom-bike-cover');
      const bike = state.bikes.find((b) => b.id === bikeId);
      if (!bike || !bike.photo_url) return;
      const resolvedMap = await repo.resolvePhotoUrls([bike.photo_url]);
      for (const [k, v] of resolvedMap.entries()) {
        state.photoUrlMap.set(k, v);
      }
      const url = getBikeCoverUrl(bike);
      if (!url) return;
      const ccLabel = bike.displacement_cc ? ` (${formatNumber(bike.displacement_cc)} cc)` : '';
      lightbox.open([url], 0, `${bike.name}${ccLabel}`);
    });
  });

  // 写真サムネイルタップ -> フルスクリーン拡大
  appRoot.querySelectorAll('[data-open-lightbox]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const logId = btn.getAttribute('data-open-lightbox');
      const photoIdx = Number(btn.getAttribute('data-photo-index')) || 0;
      const log = state.maintenanceLogs.find((l) => l.id === logId);
      if (!log || !Array.isArray(log.photo_paths) || log.photo_paths.length === 0) return;

      const resolvedMap = await repo.resolvePhotoUrls(log.photo_paths);
      for (const [k, v] of resolvedMap.entries()) {
        state.photoUrlMap.set(k, v);
      }
      const urls = log.photo_paths
        .map((p) => state.photoUrlMap.get(p) || (p.startsWith('data:') ? p : ''))
        .filter(Boolean);
      const cat = getCategoryMeta(log.category);
      const caption = log.details
        ? `${cat.label}（${formatDate(log.recorded_at)}）・${log.details}`
        : `${cat.label}（${formatDate(log.recorded_at)}）`;
      lightbox.open(urls, photoIdx, caption);
    });
  });

  // 全体サマリー：生活拠点通貨 ⇄ 他通貨枠 切替
  appRoot.querySelectorAll('[data-summary-slot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextSlot = btn.getAttribute('data-summary-slot');
      if (!nextSlot || state.summarySelectedSlot === nextSlot) return;
      state.summarySelectedSlot = nextSlot;
      render();
    });
  });

  // 全体サマリー：他通貨枠内の対象通貨プルダウン／換算先プルダウン
  document.getElementById('summary-other-source')?.addEventListener('change', (e) => {
    state.summaryOtherSourceCurrency = e.target.value || 'ALL';
    render();
  });
  document.getElementById('summary-other-target')?.addEventListener('change', (e) => {
    state.summaryOtherConvertTo = normalizeCurrencyCode(e.target.value, 'JPY');
    render();
  });

  // 設定画面：生活拠点通貨の追加・削除・並べ替え
  const persistHomeCurrencies = async (nextHomes, toastMsg) => {
    const normalized = normalizeHomeCurrencies(nextHomes, ['JPY']);
    state.settings = {
      ...state.settings,
      home_currencies: normalized,
      summary_currency: normalized[0],
    };
    state.summarySelectedSlot = null;
    state.summaryOtherConvertTo = null;
    render();
    try {
      const saved = await repo.saveSettings({
        home_currencies: normalized,
        summary_currency: normalized[0],
      });
      state.settings = { ...state.settings, ...saved, home_currencies: normalized };
      persistCurrentStateToIndexedDb();
      if (toastMsg) showToast(toastMsg, 'success');
    } catch (err) {
      showToast(`生活拠点通貨の保存エラー: ${err.message}`, 'error');
    }
  };

  appRoot.querySelectorAll('[data-toggle-home-curr]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const code = normalizeCurrencyCode(btn.getAttribute('data-toggle-home-curr'), 'JPY');
      const current = normalizeHomeCurrencies(state.settings.home_currencies, ['JPY']);
      const exists = current.includes(code);
      if (exists) {
        if (current.length <= 1) {
          showToast('生活拠点通貨は最低1つ必要です', 'warn');
          return;
        }
        const next = current.filter((c) => c !== code);
        await persistHomeCurrencies(next, `${code} を生活拠点通貨から外しました`);
      } else {
        const next = [...current, code];
        await persistHomeCurrencies(next, `${code} を生活拠点通貨（${next.length}番目）に追加しました`);
      }
    });
  });

  appRoot.querySelectorAll('[data-move-home-curr]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const code = normalizeCurrencyCode(btn.getAttribute('data-move-home-curr'), 'JPY');
      const dir = Number(btn.getAttribute('data-move-dir'));
      const current = [...normalizeHomeCurrencies(state.settings.home_currencies, ['JPY'])];
      const idx = current.indexOf(code);
      const nextIdx = idx + dir;
      if (idx < 0 || nextIdx < 0 || nextIdx >= current.length) return;
      [current[idx], current[nextIdx]] = [current[nextIdx], current[idx]];
      await persistHomeCurrencies(
        current,
        nextIdx === 0 ? `${code} を第1生活拠点（デフォルト）にしました` : '生活拠点通貨の順番を更新しました'
      );
    });
  });

  // パターンB アンダーバーの左端起点アニメーション発火（DOM再描画後の1フレーム後に幅80%へ遷移）
  const enteringPills = appRoot.querySelectorAll('.bike-pill.is-bar-entering');
  if (enteringPills.length > 0) {
    state.justActivatedPillKey = null;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        enteringPills.forEach((el) => el.classList.remove('is-bar-entering'));
      });
    });
  }

  // 設定画面：表示設定（車両タブのデザイン切替・即時反映＆localStorage保存）
  appRoot.querySelectorAll('[data-vehicle-pill-style]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextStyle =
        btn.getAttribute('data-vehicle-pill-style') === 'underline' ? 'underline' : 'border-bg';
      if (state.vehiclePillStyle === nextStyle) return;
      state.vehiclePillStyle = applyVehiclePillStyle(nextStyle);
      state.justActivatedPillKey =
        nextStyle === 'underline' ? `preview:${state.settingsPreviewActiveId || 'ninja_h2'}` : null;
      try {
        localStorage.setItem(VEHICLE_PILL_STYLE_KEY, state.vehiclePillStyle);
      } catch {
        // ignore storage quota errors
      }
      render();
    });
  });

  // 設定画面：記録画面の初期タブ切替（愛車 / 燃費記録）
  appRoot.querySelectorAll('[data-garage-default-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTab = btn.getAttribute('data-garage-default-tab') === 'fuel' ? 'fuel' : 'showcase';
      if (state.garageDefaultTab === nextTab) return;
      state.garageDefaultTab = nextTab;
      state.activeBikeTab = nextTab;
      try {
        localStorage.setItem(GARAGE_DEFAULT_TAB_KEY, nextTab);
      } catch {
        // ignore
      }
      showToast(`記録画面の初期タブを「${nextTab === 'fuel' ? '燃費記録' : '愛車'}」に変更しました`, 'success');
      render();
    });
  });

  // 設定画面：凡例プレビュー（「ninja H2」「隼」）タップで選択状態とアニメーションをその場で切替
  appRoot.querySelectorAll('[data-pill-preview-pick]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pickId = btn.getAttribute('data-pill-preview-pick') === 'hayabusa' ? 'hayabusa' : 'ninja_h2';
      state.settingsPreviewActiveId = pickId;
      appRoot.querySelectorAll('[data-pill-preview-pick]').forEach((el) => {
        el.classList.remove('is-bar-entering');
        el.classList.toggle('is-active', el.getAttribute('data-pill-preview-pick') === pickId);
      });
    });
  });

  // 設定画面：折りたたみ状態記憶（設定操作中の再描画で勝手に閉じないようにする）
  const settingsDisplayDetails = document.getElementById('settings-display-details');
  settingsDisplayDetails?.addEventListener('toggle', () => {
    state.settingsDisplayOpen = settingsDisplayDetails.open;
  });
  const settingsHomeDetails = document.getElementById('settings-home-currency-details');
  settingsHomeDetails?.addEventListener('toggle', () => {
    state.settingsHomeCurrencyOpen = settingsHomeDetails.open;
  });
  const settingsRateDetails = document.getElementById('settings-rate-details');
  settingsRateDetails?.addEventListener('toggle', () => {
    state.settingsRateOpen = settingsRateDetails.open;
  });
  const settingsSharingDetails = document.getElementById('settings-sharing-details');
  settingsSharingDetails?.addEventListener('toggle', () => {
    state.settingsSharingOpen = settingsSharingDetails.open;
  });

  // 設定画面：プロフィール編集切替・ニックネーム・丸型プロフィール写真＆ドラッグ位置/拡大調整
  document.getElementById('open-profile-edit-btn')?.addEventListener('click', () => {
    const myProfile = getProfileDisplay(state.user?.id, state.user?.email || '');
    state.isEditingProfile = true;
    state.profileDraftNickname = myProfile.nickname;
    state.profileDraftAvatar = null;
    state.profileDraftRemoveAvatar = false;
    state.profileDraftPosX = myProfile.avatar_pos_x;
    state.profileDraftPosY = myProfile.avatar_pos_y;
    state.profileDraftScale = myProfile.avatar_scale;
    render();
  });
  document.getElementById('cancel-profile-edit-btn')?.addEventListener('click', () => {
    state.isEditingProfile = false;
    state.profileDraftNickname = null;
    state.profileDraftAvatar = null;
    state.profileDraftRemoveAvatar = false;
    state.profileDraftPosX = null;
    state.profileDraftPosY = null;
    state.profileDraftScale = null;
    render();
  });

  const openProfileAvatarCrop = () => {
    const myProfile = getProfileDisplay(state.user?.id, state.user?.email || '');
    const activeUrl = state.profileDraftAvatar
      ? state.profileDraftAvatar.dataUrl
      : state.profileDraftRemoveAvatar
        ? ''
        : myProfile.avatarUrl;
    if (!activeUrl) return;
    modals.openImageCropDialog({
      imageUrl: activeUrl,
      initialPosX: state.profileDraftPosX !== null ? state.profileDraftPosX : myProfile.avatar_pos_x,
      initialPosY: state.profileDraftPosY !== null ? state.profileDraftPosY : myProfile.avatar_pos_y,
      initialScale: state.profileDraftScale !== null ? state.profileDraftScale : myProfile.avatar_scale,
      shape: 'circle',
      aspectRatio: '1 / 1',
      title: 'プロフィールアイコンを調整',
      guideLabel: '表示される範囲',
      onApply: ({ posX, posY, scale }) => {
        state.profileDraftPosX = posX;
        state.profileDraftPosY = posY;
        state.profileDraftScale = scale;
        render();
      },
    });
  };
  document.getElementById('profile-avatar-crop-trigger')?.addEventListener('click', openProfileAvatarCrop);
  document.getElementById('profile-avatar-adjust-btn')?.addEventListener('click', openProfileAvatarCrop);

  const profileNicknameInput = document.getElementById('profile-nickname-input');
  profileNicknameInput?.addEventListener('input', () => {
    state.profileDraftNickname = profileNicknameInput.value;
  });
  const profileAvatarInput = document.getElementById('profile-avatar-input');
  profileAvatarInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const myProfile = getProfileDisplay(state.user?.id, state.user?.email || '');
      const profScope = `profile:${state.user?.id || 'demo'}`;
      const existingList =
        !state.profileDraftRemoveAvatar && myProfile.rawAvatarPath
          ? [{ path: myProfile.rawAvatarPath, url: myProfile.avatarUrl || '' }]
          : [];
      const inFormHashes = state.profileDraftAvatar?.dedupeHash ? [state.profileDraftAvatar.dedupeHash] : [];
      const dedupe = await filterDuplicatePhotoFiles([file], {
        scopeKey: profScope,
        existingPhotos: existingList,
        inFormHashes,
      });
      if (dedupe.accepted.length === 0) {
        showToast(dedupe.notificationMessage || '同じ写真がすでに設定されています', 'warn');
        return;
      }
      const item = dedupe.accepted[0];
      const compressed = await compressImageFile(item.file, {
        maxDimension: APP_CONFIG.IMAGE_AVATAR_MAX_DIMENSION || 512,
        quality: APP_CONFIG.IMAGE_AVATAR_JPEG_QUALITY ?? 0.82,
      });
      compressed.dedupeHash = { sha256: item.sha256, dhash: item.dhash, fileSize: item.fileSize };
      await rememberPhotoFingerprint({
        scopeKey: profScope,
        sha256: item.sha256,
        dhash: item.dhash,
        fileSize: item.fileSize,
      });
      state.profileDraftAvatar = compressed;
      state.profileDraftRemoveAvatar = false;
      state.profileDraftPosX = 50;
      state.profileDraftPosY = 50;
      state.profileDraftScale = 1;
      render();
      showToast('プロフィール写真を読み込みました。写真をタップして位置・拡大を調整できます', 'info');
    } catch (err) {
      showToast(`写真の読み込みに失敗しました: ${err.message}`, 'error');
    } finally {
      profileAvatarInput.value = '';
    }
  });
  document.getElementById('profile-avatar-remove-btn')?.addEventListener('click', () => {
    state.profileDraftAvatar = null;
    state.profileDraftRemoveAvatar = true;
    state.profileDraftPosX = 50;
    state.profileDraftPosY = 50;
    state.profileDraftScale = 1;
    render();
  });
  const profileForm = document.getElementById('profile-form');
  profileForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (state.isSavingProfile) return;
    const myProfile = getProfileDisplay(state.user?.id, state.user?.email || '');
    const nextNickname = String(profileNicknameInput?.value || '').trim();
    const nextPosX = state.profileDraftPosX !== null ? state.profileDraftPosX : myProfile.avatar_pos_x;
    const nextPosY = state.profileDraftPosY !== null ? state.profileDraftPosY : myProfile.avatar_pos_y;
    const nextScale = state.profileDraftScale !== null ? state.profileDraftScale : myProfile.avatar_scale;
    state.isSavingProfile = true;
    render();
    try {
      const saved = await repo.saveUserProfile({
        nickname: nextNickname,
        newCompressedAvatar: state.profileDraftAvatar,
        removeAvatar: state.profileDraftRemoveAvatar,
        existingAvatarUrl: myProfile.rawAvatarPath,
        avatar_pos_x: nextPosX,
        avatar_pos_y: nextPosY,
        avatar_scale: nextScale,
      });
      upsertById(state.profiles, saved);
      state.isEditingProfile = false;
      state.profileDraftNickname = null;
      state.profileDraftAvatar = null;
      state.profileDraftRemoveAvatar = false;
      state.profileDraftPosX = null;
      state.profileDraftPosY = null;
      state.profileDraftScale = null;
      state.isSavingProfile = false;
      persistCurrentStateToIndexedDb();
      await hydratePhotoUrls();
      showToast(
        saved?._offlineQueued
          ? 'プロフィールをオフライン保存しました（復帰時に自動同期）'
          : 'プロフィールを保存しました',
        'success'
      );
      render();
    } catch (err) {
      state.isSavingProfile = false;
      showToast(`プロフィール保存エラー: ${err.message}`, 'error');
      render();
    }
  });

  // 設定画面：変換元・換算先プルダウン＆入替＆レート一覧チップ切替
  document.getElementById('setting-rate-from')?.addEventListener('change', (e) => {
    const homeCurrencies = normalizeHomeCurrencies(state.settings.home_currencies, ['JPY']);
    const prev = getEffectiveRateEditPair(homeCurrencies);
    const nextFrom = normalizeCurrencyCode(e.target.value, prev.fromCurr);
    if (nextFrom === prev.toCurr) {
      state.rateEditToCurrency = prev.fromCurr;
    }
    state.rateEditFromCurrency = nextFrom;
    render();
  });
  document.getElementById('setting-rate-to')?.addEventListener('change', (e) => {
    const homeCurrencies = normalizeHomeCurrencies(state.settings.home_currencies, ['JPY']);
    const prev = getEffectiveRateEditPair(homeCurrencies);
    const nextTo = normalizeCurrencyCode(e.target.value, prev.toCurr);
    if (nextTo === prev.fromCurr) {
      state.rateEditFromCurrency = prev.toCurr;
    }
    state.rateEditToCurrency = nextTo;
    render();
  });
  document.getElementById('swap-rate-pair-btn')?.addEventListener('click', () => {
    const homeCurrencies = normalizeHomeCurrencies(state.settings.home_currencies, ['JPY']);
    const prev = getEffectiveRateEditPair(homeCurrencies);
    state.rateEditFromCurrency = prev.toCurr;
    state.rateEditToCurrency = prev.fromCurr;
    render();
  });
  appRoot.querySelectorAll('[data-pick-rate-curr]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const homeCurrencies = normalizeHomeCurrencies(state.settings.home_currencies, ['JPY']);
      const prev = getEffectiveRateEditPair(homeCurrencies);
      const picked = normalizeCurrencyCode(btn.getAttribute('data-pick-rate-curr'), prev.fromCurr);
      if (picked === prev.toCurr) return;
      state.rateEditFromCurrency = picked;
      render();
    });
  });

  // 設定画面：任意の通貨ペア（fromCurr → toCurr）の手動レート保存
  const rateForm = document.getElementById('rate-form');
  rateForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const homeCurrencies = normalizeHomeCurrencies(state.settings.home_currencies, ['JPY']);
    const { fromCurr, toCurr } = getEffectiveRateEditPair(homeCurrencies);
    const val = Number(rateForm.rate.value);
    if (!Number.isFinite(val) || val <= 0) {
      showToast('有効な為替レートを入力してください', 'error');
      return;
    }
    const prevRates = normalizeExchangeRates(
      state.settings.exchange_rates,
      state.settings.ntd_to_jpy_rate
    );
    const nextRates = { ...prevRates };
    if (toCurr === 'JPY') {
      nextRates[fromCurr] = val;
    } else if (fromCurr === 'JPY') {
      nextRates[toCurr] = 1 / val;
    } else {
      // toCurr の対 JPY レートを基準にして fromCurr の対 JPY レートを更新（クロス換算が厳密一致）
      const toInJpy = prevRates[toCurr];
      nextRates[fromCurr] = val * toInJpy;
    }

    try {
      const saved = await repo.saveSettings({
        exchange_rates: nextRates,
        ntd_to_jpy_rate: nextRates.NTD,
        rate_source: 'manual',
        rate_updated_at: new Date().toISOString(),
      });
      state.settings = {
        ...state.settings,
        ...saved,
        exchange_rates: nextRates,
        ntd_to_jpy_rate: nextRates.NTD,
      };
      persistCurrentStateToIndexedDb();
      const disp = formatCrossRateDisplay(val);
      state.rateFetchFeedback = {
        type: 'success',
        message: `手動レート（1 ${fromCurr} = ${disp} ${toCurr}）を保存しました`,
      };
      showToast(`為替レートを 1 ${fromCurr} = ${disp} ${toCurr} に保存しました`, 'success');
      render();
    } catch (err) {
      showToast(`為替レート保存エラー: ${err.message}`, 'error');
    }
  });

  // 設定画面：公開為替APIから全5通貨一括取得＆フォールバック
  document.getElementById('fetch-rate-api-btn')?.addEventListener('click', async () => {
    state.isFetchingRate = true;
    render();

    const fallbackRates = normalizeExchangeRates(
      state.settings.exchange_rates,
      state.settings.ntd_to_jpy_rate
    );
    const result = await fetchLatestExchangeRatesToJpy(fallbackRates);
    state.isFetchingRate = false;

    if (result.ok) {
      try {
        const saved = await repo.saveSettings({
          exchange_rates: result.rates,
          ntd_to_jpy_rate: result.rates.NTD,
          rate_source: 'api',
          rate_updated_at: result.updatedAt,
        });
        state.settings = {
          ...state.settings,
          ...saved,
          exchange_rates: result.rates,
          ntd_to_jpy_rate: result.rates.NTD,
        };
        state.rateFetchFeedback = {
          type: 'success',
          message: `${result.message}（取得元: ${result.provider}）`,
        };
        showToast(result.message, 'success');
      } catch (err) {
        showToast(`レート保存に失敗しました: ${err.message}`, 'error');
      }
    } else {
      state.rateFetchFeedback = {
        type: 'fallback',
        message: result.message,
      };
      showToast(result.message, 'warn');
    }
    render();
  });

  // 設定画面：フレンドサブ画面・再同期＋キャッシュ更新・エクスポート・デモ初期化・ログアウト
  if (state.activeNav === 'settings') {
    refreshKeyImageCacheStats();
    if (!state.friendsLoaded) {
      refreshFriendsOverview({ silent: true, rerender: true }).catch(() => {});
    }
  }
  document.getElementById('open-friends-view-btn')?.addEventListener('click', () => {
    state.settingsSubView = 'friends';
    render();
    refreshFriendsOverview({ silent: true, rerender: true }).catch(() => {});
  });
  document.getElementById('friends-back-to-settings-btn')?.addEventListener('click', () => {
    state.settingsSubView = 'main';
    state.friendUsernameEditing = false;
    render();
  });
  document.getElementById('friend-open-username-edit-btn')?.addEventListener('click', () => {
    const cur = state.friendsOverview?.my_username || '';
    state.friendUsernameEditing = true;
    state.friendUsernameDraft = cur;
    state.friendUsernameError = '';
    state.friendUsernameCheck = cur
      ? { state: 'done', available: true, reason: 'CURRENT_OWN', normalized: cur }
      : { state: 'idle', available: false, reason: '', normalized: '' };
    render();
  });
  document.getElementById('friend-cancel-username-edit-btn')?.addEventListener('click', () => {
    state.friendUsernameEditing = false;
    state.friendUsernameError = '';
    render();
  });
  document.getElementById('friend-username-input')?.addEventListener('input', (ev) => {
    const rawVal = String(ev.target?.value || '');
    state.friendUsernameDraft = rawVal;
    state.friendUsernameError = '';
    if (friendUsernameCheckTimer) clearTimeout(friendUsernameCheckTimer);

    const statusEl = document.getElementById('friend-username-status');
    const saveBtn = document.getElementById('friend-save-username-btn');
    const setInlineStatus = (cls, text, canSave) => {
      if (statusEl) {
        statusEl.className = `friend-id-status ${cls}`;
        statusEl.textContent = text;
      }
      if (saveBtn) saveBtn.disabled = !canSave;
    };

    const localVal = normalizeAndValidateUsername(rawVal);
    if (!localVal.ok) {
      state.friendUsernameCheck = {
        state: rawVal.trim() ? 'done' : 'idle',
        available: false,
        reason: localVal.reason,
        normalized: localVal.normalized,
      };
      if (!rawVal.trim()) {
        setInlineStatus('', '', false);
      } else if (localVal.reason === 'RESERVED') {
        setInlineStatus('is-ng', '✕ 予約語のため使用できません', false);
      } else {
        setInlineStatus('is-ng', '✕ 3〜20文字の半角英数字・_・.（先頭/末尾の.と連続..は不可）', false);
      }
      return;
    }

    state.friendUsernameCheck = { state: 'checking', available: false, reason: '', normalized: localVal.normalized };
    setInlineStatus('is-checking', '空き状況を確認中...', false);

    friendUsernameCheckTimer = setTimeout(async () => {
      try {
        const res = await repo.checkUsernameAvailable(localVal.normalized);
        if (normalizeAndValidateUsername(state.friendUsernameDraft).normalized !== localVal.normalized) return;
        state.friendUsernameCheck = {
          state: 'done',
          available: Boolean(res?.available),
          reason: res?.reason || '',
          normalized: res?.normalized || localVal.normalized,
        };
        if (res?.available) {
          setInlineStatus(
            'is-ok',
            res.reason === 'CURRENT_OWN'
              ? '✓ 現在のユーザーIDです'
              : `✓ @${res.normalized || localVal.normalized} は使用できます`,
            true
          );
        } else if (res?.reason === 'USERNAME_TAKEN') {
          setInlineStatus('is-ng', '✕ すでに使われています', false);
        } else if (res?.reason === 'RESERVED') {
          setInlineStatus('is-ng', '✕ 予約語のため使用できません', false);
        } else {
          setInlineStatus('is-ng', '✕ 使用できない形式・予約語です', false);
        }
      } catch {
        setInlineStatus('is-ng', '✕ 空き確認に失敗しました（通信状況を確認してください）', false);
      }
    }, 280);
  });
  document.getElementById('friend-username-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (state.friendUsernameSaving) return;
    const rawVal = document.getElementById('friend-username-input')?.value || state.friendUsernameDraft;
    state.friendUsernameSaving = true;
    state.friendUsernameError = '';
    render();
    try {
      const res = await repo.setMyUsername(rawVal);
      state.friendUsernameSaving = false;
      if (res?.ok) {
        state.friendUsernameEditing = false;
        await refreshFriendsOverview({ silent: true });
        showToast(`ユーザーIDを @${res.username} に設定しました`, 'success');
      } else if (res?.code === 'USERNAME_TAKEN') {
        state.friendUsernameError = 'そのユーザーIDは他のユーザーに取得されました。別のIDをお試しください。';
        state.friendUsernameCheck = {
          state: 'done',
          available: false,
          reason: 'USERNAME_TAKEN',
          normalized: res?.normalized || '',
        };
      } else if (res?.code === 'RESERVED') {
        state.friendUsernameError = '予約語のため使用できません。別のIDを入力してください。';
      } else {
        state.friendUsernameError = 'ユーザーIDを保存できませんでした。形式を確認してください。';
      }
      render();
    } catch (err) {
      state.friendUsernameSaving = false;
      state.friendUsernameError = `保存に失敗しました: ${err?.message || err}`;
      render();
    }
  });
  document.getElementById('friend-copy-id-btn')?.addEventListener('click', async () => {
    const uname = state.friendsOverview?.my_username;
    if (!uname) return;
    try {
      await navigator.clipboard.writeText(`@${uname}`);
      showToast(`@${uname} をコピーしました`, 'success');
    } catch {
      showToast(`@${uname}`, 'info');
    }
  });
  document.getElementById('friend-copy-link-btn')?.addEventListener('click', async () => {
    const uname = state.friendsOverview?.my_username;
    if (!uname) return;
    const inviteUrl = `${window.location.origin}${window.location.pathname}?friend=${encodeURIComponent(uname)}`;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      showToast('フレンド招待リンクをコピーしました', 'success');
    } catch {
      showToast(inviteUrl, 'info');
    }
  });
  document.getElementById('friend-search-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const val = document.getElementById('friend-search-input')?.value || '';
    await runFriendLookup(val);
  });
  document.getElementById('friend-send-req-btn')?.addEventListener('click', async (ev) => {
    const targetUsername = ev.currentTarget?.getAttribute('data-target-username');
    if (!targetUsername) return;
    try {
      const res = await repo.sendFriendRequest(targetUsername);
      if (res?.ok) {
        if (res.status === 'already_friends') showToast('すでにフレンドです', 'info');
        else if (res.status === 'already_sent') showToast('すでに申請済みです', 'info');
        else if (res.status === 'incoming_pending') showToast('相手からすでに申請が届いています。受信欄から承認できます', 'info');
        else showToast(`@${targetUsername} にフレンド申請を送りました`, 'success');
        state.friendSearchResult = null;
        state.friendSearchQuery = '';
        await refreshFriendsOverview({ silent: true, rerender: true });
      } else {
        showToast('申請を送信できませんでした', 'error');
      }
    } catch (err) {
      showToast(`申請エラー: ${err?.message || err}`, 'error');
    }
  });
  appRoot.querySelectorAll('[data-respond-friend-req]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const fsId = btn.getAttribute('data-respond-friend-req');
      const action = btn.getAttribute('data-action');
      if (!fsId || !action) return;
      try {
        const res = await repo.respondFriendRequest(fsId, action);
        if (res?.ok) {
          showToast(
            action === 'accept'
              ? 'フレンドになりました！'
              : action === 'decline'
                ? 'フレンド申請を拒否しました'
                : 'フレンド申請を取り消しました',
            action === 'accept' ? 'success' : 'info'
          );
          await refreshFriendsOverview({ silent: true, rerender: true });
        } else {
          showToast('処理できませんでした', 'error');
        }
      } catch (err) {
        showToast(`エラー: ${err?.message || err}`, 'error');
      }
    });
  });
  appRoot.querySelectorAll('[data-respond-direct-inv]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const invId = btn.getAttribute('data-respond-direct-inv');
      const action = btn.getAttribute('data-action');
      if (!invId || !action) return;
      try {
        const res = await repo.respondDirectInvitation(invId, action);
        if (res?.ok) {
          if (action === 'accept') {
            showToast(`「${res.target_label || '共有'}」に参加しました！`, 'success');
            await refreshAllData({ silent: true });
          } else {
            showToast(action === 'decline' ? '招待を辞退しました' : '招待を取り消しました', 'info');
            await refreshFriendsOverview({ silent: true, rerender: true });
          }
        } else {
          showToast(res?.code === 'TARGET_NOT_FOUND' ? '対象の車両または旅はすでに削除されています' : '招待を処理できませんでした', 'error');
          await refreshFriendsOverview({ silent: true, rerender: true });
        }
      } catch (err) {
        showToast(`招待処理エラー: ${err?.message || err}`, 'error');
      }
    });
  });
  appRoot.querySelectorAll('[data-remove-friend-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const fid = btn.getAttribute('data-remove-friend-id');
      const fname = btn.getAttribute('data-friend-name') || 'このフレンド';
      if (!fid) return;
      if (!confirm(`${fname} をフレンドから解除しますか？\n※共有済みの車両や旅からは自動解除されません。`)) return;
      try {
        const res = await repo.removeFriend(fid);
        if (res?.ok) {
          showToast(`${fname} のフレンドを解除しました`);
          await refreshFriendsOverview({ silent: true, rerender: true });
        } else {
          showToast('フレンド解除に失敗しました', 'error');
        }
      } catch (err) {
        showToast(`エラー: ${err?.message || err}`, 'error');
      }
    });
  });
  document.getElementById('manual-sync-btn')?.addEventListener('click', () => {
    runFullSyncAndCacheReset();
  });

  // プライバシーポリシー・利用規約モーダル＆ワンタップ同意
  appRoot.querySelectorAll('[data-open-policy-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      modals.openPolicyModal();
    });
  });

  document.getElementById('settings-policy-agree-btn')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    if (btn) btn.disabled = true;
    try {
      const ver = APP_CONFIG.POLICY_VERSION || 'v1.0';
      const nowIso = new Date().toISOString();
      const res = await repo.savePolicyAgreement(ver, nowIso);
      if (res?.ok) {
        const myProf = (state.profiles || []).find(
          (p) => String(p.id) === String(state.user?.id || '')
        );
        if (myProf) {
          myProf.agreed_policy_version = ver;
          myProf.agreed_policy_at = nowIso;
        }
        showToast(`規約（${ver}）への同意を記録しました`, 'success');
        render();
      } else {
        showToast('同意の記録を完了できませんでした（マイグレーション未適用またはオフライン）', 'warn');
        if (btn) btn.disabled = false;
      }
    } catch (err) {
      showToast(`同意の記録に失敗しました: ${err?.message || err}`, 'error');
      if (btn) btn.disabled = false;
    }
  });

  // オーナー専用運営管理画面を開く
  document.getElementById('open-owner-feedback-admin-btn')?.addEventListener('click', () => {
    openOwnerFeedbackAdminScreen();
  });

  // ご意見・不具合報告折りたたみ＆フォーム
  const settingsFeedbackDetails = document.getElementById('settings-feedback-details');
  settingsFeedbackDetails?.addEventListener('toggle', () => {
    state.settingsFeedbackOpen = Boolean(settingsFeedbackDetails.open);
  });
  const settingsFeedbackHistoryDetails = document.getElementById('settings-feedback-history-details');
  settingsFeedbackHistoryDetails?.addEventListener('toggle', () => {
    state.settingsFeedbackHistoryOpen = Boolean(settingsFeedbackHistoryDetails.open);
  });

  appRoot.querySelectorAll('[data-fb-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.feedbackDraftCategory = btn.getAttribute('data-fb-cat') || 'bug';
      appRoot.querySelectorAll('[data-fb-cat]').forEach((el) => {
        el.classList.toggle('is-active', el.getAttribute('data-fb-cat') === state.feedbackDraftCategory);
      });
    });
  });

  const fbMsgInput = document.getElementById('feedback-message-input');
  fbMsgInput?.addEventListener('input', () => {
    state.feedbackDraftMessage = fbMsgInput.value;
  });

  const fbAttachInput = document.getElementById('feedback-attach-input');
  document.getElementById('feedback-attach-pick-btn')?.addEventListener('click', () => {
    fbAttachInput?.click();
  });
  document.getElementById('feedback-attach-clear-btn')?.addEventListener('click', () => {
    state.feedbackDraftAttachment = null;
    render();
  });
  fbAttachInput?.addEventListener('change', async () => {
    const file = fbAttachInput.files?.[0];
    fbAttachInput.value = '';
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, {
        maxDimension: APP_CONFIG.FEEDBACK_IMAGE_MAX_DIMENSION || 1440,
        quality: APP_CONFIG.FEEDBACK_IMAGE_JPEG_QUALITY ?? 0.82,
      });
      state.feedbackDraftAttachment = compressed;
      render();
    } catch (err) {
      showToast(`添付画像の読み込みに失敗しました: ${err?.message || err}`, 'error');
    }
  });

  document.getElementById('feedback-report-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (state.isSubmittingFeedback) return;
    const msg = String(document.getElementById('feedback-message-input')?.value || '').trim();
    if (!msg) {
      showToast('内容を入力してください', 'warn');
      return;
    }
    state.isSubmittingFeedback = true;
    state.feedbackDraftMessage = msg;
    render();
    try {
      const created = await repo.submitFeedbackReport({
        category: state.feedbackDraftCategory,
        message: msg,
        compressedAttachment: state.feedbackDraftAttachment,
        appVersion: APP_CONFIG.APP_VERSION || 'v123',
        clientInfo: {
          viewport: `${window.innerWidth}x${window.innerHeight}`,
          userAgent: navigator.userAgent || '',
          activeTab: state.lastContentNav || 'settings',
        },
      });
      state.feedbackDraftMessage = '';
      state.feedbackDraftAttachment = null;
      state.isSubmittingFeedback = false;
      if (created) {
        state.myFeedbackReports = [created, ...state.myFeedbackReports];
        if (created.attachment_path) {
          const resolved = await repo.resolveFeedbackAttachmentUrls([created.attachment_path]);
          for (const [k, v] of resolved.entries()) {
            state.feedbackAttachmentUrlMap.set(k, v);
          }
        }
      }
      if (state.isOwnerAdmin) {
        state.ownerReceivedFeedbackCount = await repo.countReceivedFeedbackForOwner();
      }
      showToast('ご意見・不具合報告を送信しました。ありがとうございます！', 'success');
      render();
    } catch (err) {
      state.isSubmittingFeedback = false;
      showToast(`送信に失敗しました: ${err?.message || err}`, 'error');
      render();
    }
  });

  appRoot.querySelectorAll('[data-open-fb-img]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const url = btn.getAttribute('data-open-fb-img');
      if (url) lightbox.open([url], 0, '添付スクリーンショット');
    });
  });

  // アカウント削除（退会）モーダル
  document.getElementById('open-delete-account-btn')?.addEventListener('click', () => {
    modals.openDeleteAccountModal({
      isOwner: Boolean(state.isOwnerAdmin),
      onConfirmDelete: async () => {
        await repo.unsubscribeRealtime();
        await repo.deleteMyAccount();
        await signOutUser().catch(() => {});
        purgeAllLocalDataAfterAccountDeletion();
        render();
        showToast('アカウントとデータを完全に削除しました', 'success');
      },
    });
  });

  document.getElementById('export-json-btn')?.addEventListener('click', () => {
    const payload = {
      exported_at: new Date().toISOString(),
      settings: state.settings,
      bikes: state.bikes,
      fuel_logs: state.fuelLogs,
      maintenance_logs: state.maintenanceLogs,
      trip_logs: state.tripLogs,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `motolog-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('JSONバックアップをダウンロードしました', 'success');
  });

  document.getElementById('reset-demo-btn')?.addEventListener('click', async () => {
    if (!confirm('デモ用サンプルデータを初期状態に戻しますか？')) return;
    repo.resetDemoData();
    await refreshAllData();
    showToast('デモデータを初期化しました', 'success');
  });

  document.getElementById('logout-btn')?.addEventListener('click', () => {
    requestLogoutWithConfirm();
  });
}

// ============================================================================
// モーダル起動ハンドラ
// ============================================================================
function getActiveBikeAndStats() {
  const bike = state.bikes.find((b) => b.id === state.activeBikeId) || state.bikes[0];
  if (!bike) return null;
  const stats = calculateBikeStats(bike, state.fuelLogs, state.maintenanceLogs, state.tripLogs);
  return { bike, stats };
}

function openBikeEditor(bike, defaults = {}) {
  const ownerFlag = bike ? isBikeOwner(bike) : true;
  const sharedFlag = bike ? isBikeShared(bike) : false;
  const memberCount = bike ? getBikeMembersForBike(bike.id).length : 0;

  modals.openBikeModal({
    bike,
    defaultVehicleType: defaults.defaultVehicleType || 'bike',
    defaultOwnershipType: defaults.defaultOwnershipType || 'owned',
    existingPhotoResolvedUrl: bike ? getBikeCoverUrl(bike) : '',
    isOwner: ownerFlag,
    isShared: sharedFlag,
    sharedMemberCount: memberCount,
    onOpenShare: bike ? (targetBike) => openBikeShareEditor(targetBike) : null,
    onPreviewTheme: (themeDraft) => applyThemeColor(themeDraft),
    onCancelTheme: () => syncActiveBikeTheme(),
    onSave: async (payload, photoOptions = {}) => {
      if (bike) {
        const groupChanged =
          (bike.ownership_type || 'owned') !== (payload.ownership_type || 'owned') ||
          (bike.vehicle_type === 'car') !== (payload.vehicle_type === 'car');
        const nextPayload = {
          ...payload,
          sort_order: groupChanged
            ? getNextSortOrderForGroup(payload.ownership_type, payload.vehicle_type, bike.id)
            : Number.isFinite(Number(bike.sort_order))
              ? Number(bike.sort_order)
              : 0,
        };
        const updated = await repo.updateBike(bike.id, nextPayload, photoOptions);
        upsertById(state.bikes, updated);
        if (updated.ownership_type === 'wishlist') {
          state.bikesManageTab = 'wishlist';
          rememberSelectedVehicleForCategory('wishlist', updated.id);
          if (updated.id === state.activeBikeId && state.activeNav === 'garage') {
            state.garageOwnershipTab = 'wishlist';
            state.shouldEnsureSelectedPillVisible = true;
          }
        } else if (updated.id === state.activeBikeId) {
          const updatedCat = normalizeOwnershipCategory(updated.ownership_type);
          state.garageOwnershipTab = updatedCat;
          rememberSelectedVehicleForCategory(updatedCat, updated.id);
        }
        await hydratePhotoUrls();
        persistCurrentStateToIndexedDb();
        showToast(
          `「${updated.name}」を更新しました${updated?._offlineQueued ? '（オフライン保存済・復帰時に自動同期）' : ''}`,
          'success'
        );
      } else {
        const nextPayload = {
          ...payload,
          sort_order: getNextSortOrderForGroup(payload.ownership_type, payload.vehicle_type),
        };
        const created = await repo.createBike(nextPayload, photoOptions);
        upsertById(state.bikes, created);
        if (created.ownership_type === 'wishlist') {
          state.bikesManageTab = 'wishlist';
          rememberSelectedVehicleForCategory('wishlist', created.id);
          if (state.activeNav === 'garage') {
            state.garageOwnershipTab = 'wishlist';
            state.activeBikeId = created.id;
            localStorage.setItem(SELECTED_BIKE_KEY, created.id);
            state.shouldEnsureSelectedPillVisible = true;
          }
        } else {
          const createdCat = normalizeOwnershipCategory(created.ownership_type);
          state.activeBikeId = created.id;
          state.garageOwnershipTab = createdCat;
          rememberSelectedVehicleForCategory(createdCat, created.id);
          localStorage.setItem(SELECTED_BIKE_KEY, created.id);
          state.shouldEnsureSelectedPillVisible = true;
        }
        await hydratePhotoUrls();
        persistCurrentStateToIndexedDb();
        showToast(
          `「${created.name}」を登録しました${created?._offlineQueued ? '（オフライン保存済・復帰時に自動同期）' : ''}`,
          'success'
        );
      }
      render();
    },
    onDelete: async (target) => {
      const res = await repo.deleteBike(target.id);
      state.bikes = state.bikes.filter((b) => b.id !== target.id);
      state.fuelLogs = state.fuelLogs.filter((f) => f.bike_id !== target.id);
      state.maintenanceLogs = state.maintenanceLogs.filter((m) => m.bike_id !== target.id);
      state.tripLogs = state.tripLogs.filter((t) => t.bike_id !== target.id);
      if (state.activeTripId && !state.tripLogs.some((t) => t.id === state.activeTripId)) {
        state.activeTripId = null;
      }
      ensureActiveBikeSelected();
      persistCurrentStateToIndexedDb();
      showToast(
        `「${target.name}」を削除しました${res?._offlineQueued ? '（オフライン保存済）' : ''}`
      );
      render();
    },
  });
}

async function moveWishlistBikeToOwned(bike) {
  if (!bike) return;
  const latest = state.bikes.find((b) => b.id === bike.id) || bike;
  if (latest.ownership_type !== 'wishlist') return;
  if (!confirm(`「${latest.name}」を所有車両へ移動しますか？`)) return;
  try {
    const nextRental = { ...(latest.rental_info || {}) };
    delete nextRental.__wishlist;
    const updated = await applyBikeCarePatch(latest.id, {
      ownership_type: 'owned',
      rental_info: nextRental,
    });
    state.bikesManageTab = 'owned';
    state.garageOwnershipTab = 'owned';
    state.activeBikeId = latest.id;
    localStorage.setItem(SELECTED_BIKE_KEY, latest.id);
    const offlineSuffix = updated?._offlineQueued ? '（オフライン保存済・復帰時に自動同期）' : '';
    showToast(`「${latest.name}」を所有車両へ移動しました${offlineSuffix}`, 'success');
    render();
  } catch (err) {
    console.error(err);
    showToast(err?.message || '所有車両への移動に失敗しました', 'error');
  }
}

async function openBikeShareEditor(bike) {
  if (!bike) return;
  const ownerFlag = isBikeOwner(bike);
  let info = { members: getBikeMembersForBike(bike.id), invite: null, missingTable: state.sharingTableMissing };
  try {
    info = await repo.getBikeSharingInfo(bike.id, ownerFlag);
    state.sharingTableMissing = Boolean(info.missingTable);
    if (!info.missingTable) {
      state.bikeMembers = [
        ...state.bikeMembers.filter((m) => String(m.bike_id) !== String(bike.id)),
        ...(info.members || []),
      ];
    }
  } catch (err) {
    showToast(`共有情報の読み込みに失敗しました: ${err.message}`, 'error');
  }

  if (!state.friendsLoaded) {
    await refreshFriendsOverview({ silent: true });
  } else {
    await hydrateFriendAvatarUrls();
  }
  const resolvedBikeFriendCandidates = (state.friendsOverview?.friends || []).map((fr) => ({
    ...fr,
    resolved_avatar_url: fr.avatar_url ? getKeyCachedPhotoUrl(fr.avatar_url) : '',
  }));
  const pendingBikeFriendInviteIds = (state.friendsOverview?.outgoing_invites || [])
    .filter((inv) => inv.kind === 'bike' && String(inv.target_id) === String(bike.id))
    .map((inv) => inv.invitee?.id)
    .filter(Boolean);

  modals.openBikeShareModal({
    bike,
    isOwner: ownerFlag,
    currentUserId: state.user?.id || '',
    initialMembers: info.members || [],
    initialInvite: info.invite || null,
    friendCandidates: resolvedBikeFriendCandidates,
    pendingFriendInviteUserIds: pendingBikeFriendInviteIds,
    friendsMigrationMissing: Boolean(state.friendsOverview?.missingMigration),
    sharingTableMissing: Boolean(info.missingTable),
    isDemoMode: state.mode !== 'supabase',
    resolveMemberProfile: (uid, email) => getProfileDisplay(uid, email),
    onInviteFriend: async (friendUid) => {
      const res = await repo.sendDirectInvitation('bike', bike.id, friendUid, 'editor');
      if (res?.ok) {
        await refreshFriendsOverview({ silent: true });
        render();
      }
      return res;
    },
    onCreateInvite: async (bikeId) => {
      const created = await repo.createBikeInvite(bikeId, 168);
      showToast(`招待コード「${created.code}」を発行しました`, 'success');
      return created;
    },
    onRevokeInvite: async (bikeId) => {
      await repo.revokeBikeInvite(bikeId);
      showToast('招待コードを無効化しました');
    },
    onRemoveMember: async (memberRowId) => {
      await repo.removeBikeMember(memberRowId);
      state.bikeMembers = state.bikeMembers.filter((m) => String(m.id) !== String(memberRowId));
      showToast('共有メンバーを解除しました');
      render();
    },
    onLeaveShare: async (memberRowId) => {
      await repo.removeBikeMember(memberRowId);
      await refreshAllData({ silent: true });
      showToast(`「${bike.name}」の共有から抜けました`);
    },
  });
}

function openJoinSharedBikeEditor() {
  modals.openJoinSharedBikeModal({
    sharingTableMissing: state.sharingTableMissing,
    isDemoMode: state.mode !== 'supabase',
    onJoin: async (code) => {
      const res = await repo.joinBikeByInviteCode(code);
      await refreshAllData({ silent: true });
      const targetBike = state.bikes.find((b) => String(b.id) === String(res?.bike_id));
      if (targetBike) {
        state.activeBikeId = targetBike.id;
        state.garageOwnershipTab = targetBike.ownership_type === 'rental' ? 'rental' : 'owned';
        state.bikesManageTab = state.garageOwnershipTab;
        localStorage.setItem(SELECTED_BIKE_KEY, targetBike.id);
      }
      if (res?.status === 'already_owner') {
        showToast(`「${res.bike_name || '車両'}」はすでにあなたがオーナーの車両です`, 'info');
      } else if (res?.status === 'already_member') {
        showToast(`「${res.bike_name || '車両'}」はすでに共有一覧に追加済みです`, 'info');
      } else {
        showToast(`「${res?.bike_name || '共有車両'}」を一覧に追加しました！`, 'success');
      }
      render();
    },
  });
}

async function openTripShareEditor(trip) {
  if (!trip) return;
  const ownerFlag = isTripOwner(trip);
  const bike = state.bikes.find((b) => String(b.id) === String(trip.bike_id)) || null;
  let info = {
    members: getTripMembersForTrip(trip.id),
    invite: null,
    missingTable: state.tripSharingTableMissing,
  };
  try {
    info = await repo.getTripSharingInfo(trip.id, ownerFlag);
    state.tripSharingTableMissing = Boolean(info.missingTable);
    if (!info.missingTable) {
      state.tripMembers = [
        ...state.tripMembers.filter((m) => String(m.trip_id) !== String(trip.id)),
        ...(info.members || []),
      ];
    }
  } catch (err) {
    showToast(`旅の共有情報の読み込みに失敗しました: ${err.message}`, 'error');
  }

  const directInviteCandidates = ownerFlag ? getDirectInviteCandidatesForTrip(trip) : [];
  if (!state.friendsLoaded) {
    await refreshFriendsOverview({ silent: true });
  } else {
    await hydrateFriendAvatarUrls();
  }
  const resolvedTripFriendCandidates = (state.friendsOverview?.friends || []).map((fr) => ({
    ...fr,
    resolved_avatar_url: fr.avatar_url ? getKeyCachedPhotoUrl(fr.avatar_url) : '',
  }));
  const pendingTripFriendInviteIds = (state.friendsOverview?.outgoing_invites || [])
    .filter((inv) => inv.kind === 'trip' && String(inv.target_id) === String(trip.id))
    .map((inv) => inv.invitee?.id)
    .filter(Boolean);

  modals.openTripShareModal({
    trip,
    bikeName: bike?.name || '',
    isOwner: ownerFlag,
    currentUserId: state.user?.id || '',
    initialMembers: info.members || [],
    initialInvite: info.invite || null,
    directInviteCandidates,
    friendCandidates: resolvedTripFriendCandidates,
    pendingFriendInviteUserIds: pendingTripFriendInviteIds,
    friendsMigrationMissing: Boolean(state.friendsOverview?.missingMigration),
    tripSharingTableMissing: Boolean(info.missingTable),
    isDemoMode: state.mode !== 'supabase',
    resolveMemberProfile: (uid, email) => getProfileDisplay(uid, email),
    onInviteFriend: async (friendUid) => {
      const res = await repo.sendDirectInvitation('trip', trip.id, friendUid, 'editor');
      if (res?.ok) {
        await refreshFriendsOverview({ silent: true });
        render();
      }
      return res;
    },
    onDirectInvite: async (targetUserId) => {
      const res = await repo.inviteUserToTrip(trip.id, targetUserId);
      const refreshed = await repo.getTripSharingInfo(trip.id, true).catch(() => null);
      if (refreshed && !refreshed.missingTable) {
        state.tripMembers = [
          ...state.tripMembers.filter((m) => String(m.trip_id) !== String(trip.id)),
          ...(refreshed.members || []),
        ];
      }
      persistCurrentStateToIndexedDb();
      render();
      return {
        ...res,
        members: refreshed?.members || null,
      };
    },
    onCreateInvite: async (tripId) => {
      const created = await repo.createTripInvite(tripId, 168);
      showToast(`旅の招待コード「${created.code}」を発行しました`, 'success');
      return created;
    },
    onRevokeInvite: async (tripId) => {
      await repo.revokeTripInvite(tripId);
      showToast('旅の招待コードを無効化しました');
    },
    onRemoveMember: async (memberRowId) => {
      await repo.removeTripMember(memberRowId);
      state.tripMembers = state.tripMembers.filter((m) => String(m.id) !== String(memberRowId));
      persistCurrentStateToIndexedDb();
      showToast('メンバー・招待を更新しました');
      render();
    },
    onLeaveShare: async (memberRowId) => {
      await repo.removeTripMember(memberRowId);
      state.activeTripId = null;
      await refreshAllData({ silent: true });
      showToast(`「${trip.title}」の共有から抜けました`);
    },
  });
}

function openJoinSharedTripEditor() {
  modals.openJoinSharedTripModal({
    tripSharingTableMissing: state.tripSharingTableMissing,
    isDemoMode: state.mode !== 'supabase',
    onJoin: async (code) => {
      const res = await repo.joinTripByInviteCode(code);
      await refreshAllData({ silent: true });
      if (res?.trip_id && state.tripLogs.some((t) => String(t.id) === String(res.trip_id))) {
        state.activeNav = 'trips';
        state.activeTripId = res.trip_id;
        state.activeTripDetailTab = 'memories';
      }
      if (res?.status === 'already_owner') {
        showToast(`「${res.trip_title || '旅の記録'}」はあなたが作成した旅です`, 'info');
      } else if (res?.status === 'already_member') {
        showToast(`「${res.trip_title || '旅の記録'}」にはすでに参加済みです`, 'info');
      } else {
        showToast(`旅「${res?.trip_title || '共有された旅'}」に参加しました！`, 'success');
      }
      render();
    },
  });
}

function openVehicleSortEditor(ownershipType = 'owned') {
  const isRental = ownershipType === 'rental';
  const { motos, cars, groupOrder } = getVehicleGroupsByOwnership(ownershipType);

  modals.openVehicleSortModal({
    ownershipType,
    initialGroupOrder: groupOrder,
    motos,
    cars,
    onSave: async ({ groupOrder: nextGroupOrder, bikeIds, carIds }) => {
      const settingKey = isRental ? 'rental_vehicle_group_order' : 'owned_vehicle_group_order';
      const savedSettings = await repo.saveSettings({ [settingKey]: nextGroupOrder });
      state.settings = savedSettings;

      const orderEntries = [
        ...bikeIds.map((id, idx) => ({ id, sort_order: idx })),
        ...carIds.map((id, idx) => ({ id, sort_order: idx })),
      ];
      const { updated, missingColumn, offlineQueued } = await repo.saveBikesSortOrder(orderEntries);

      if (missingColumn || offlineQueued) {
        const orderMap = new Map(orderEntries.map((e) => [e.id, e.sort_order]));
        state.bikes = state.bikes.map((b) =>
          orderMap.has(String(b.id)) ? { ...b, sort_order: orderMap.get(String(b.id)) } : b
        );
        persistCurrentStateToIndexedDb();
        showToast(
          offlineQueued
            ? '車両の並び順をオフライン保存しました（復帰時に自動同期）'
            : '画面に反映しました（他端末へ同期するには Supabase で sort_order 追加SQLを実行してください）',
          offlineQueued ? 'success' : 'warn'
        );
      } else {
        for (const u of updated) {
          upsertById(state.bikes, u);
        }
        persistCurrentStateToIndexedDb();
        showToast('車両の並び順を保存しました', 'success');
      }
      render();
    },
  });
}

async function linkExistingFuelLogToTrip(tripId, fuelLogId) {
  const latestTrip = state.tripLogs.find((t) => t.id === tripId);
  if (!latestTrip || !fuelLogId) return null;
  const { spots, expenses, linkedFuels, tripOnlyFuels, costOverrides, distanceMeta, coverMeta } =
    splitTripSpotsAndExpenses(latestTrip);
  if (linkedFuels.some((lf) => String(lf.fuel_log_id) === String(fuelLogId))) {
    return latestTrip;
  }
  const nextLinkedFuels = [
    ...linkedFuels,
    { id: `link-fuel-${fuelLogId}`, entry_type: 'linked_fuel', fuel_log_id: String(fuelLogId) },
  ];
  const updated = await repo.updateTripSpots(
    tripId,
    rebuildTripSpotsWithPatch(latestTrip, { linkedFuels: nextLinkedFuels }),
    []
  );
  upsertById(state.tripLogs, updated);
  return updated;
}

async function unlinkOutOfRangeTripFuel(trip, fuelLogId) {
  const latestTrip = state.tripLogs.find((t) => t.id === trip.id) || trip;
  const { spots, expenses, linkedFuels, tripOnlyFuels, costOverrides, distanceMeta, coverMeta } =
    splitTripSpotsAndExpenses(latestTrip);
  const nextLinkedFuels = linkedFuels.filter((lf) => String(lf.fuel_log_id) !== String(fuelLogId));
  try {
    const updated = await repo.updateTripSpots(
      latestTrip.id,
      rebuildTripSpotsWithPatch(latestTrip, { linkedFuels: nextLinkedFuels }),
      []
    );
    upsertById(state.tripLogs, updated);
    showToast('期間外の給油連携を解除しました');
    render();
  } catch (err) {
    showToast(`連携解除エラー: ${err.message}`, 'error');
  }
}

function openTripFuelLinkEditor(trip) {
  const bike = state.bikes.find((b) => b.id === trip.bike_id);
  if (!bike) return;
  const bikeStats = calculateBikeStats(bike, state.fuelLogs, state.maintenanceLogs, state.tripLogs);
  const tripStats = calculateTripStats(trip, bike, state.fuelLogs, state.maintenanceLogs);

  modals.openTripFuelLinkModal({
    trip,
    bike,
    candidateFuelLogs: bikeStats.fuelLogsDesc,
    autoMatchedFuelIds: tripStats.autoMatchedFuelIds,
    linkedFuelIds: tripStats.linkedFuelIds,
    onSave: async (nextLinkedIds) => {
      const latestTrip = state.tripLogs.find((t) => t.id === trip.id) || trip;
      const { spots, expenses, tripOnlyFuels, costOverrides, distanceMeta, coverMeta } =
        splitTripSpotsAndExpenses(latestTrip);
      const nextLinkedFuels = nextLinkedIds.map((fid) => ({
        id: `link-fuel-${fid}`,
        entry_type: 'linked_fuel',
        fuel_log_id: String(fid),
      }));
      const updated = await repo.updateTripSpots(
        latestTrip.id,
        rebuildTripSpotsWithPatch(latestTrip, { linkedFuels: nextLinkedFuels }),
        []
      );
      upsertById(state.tripLogs, updated);
      showToast(
        nextLinkedIds.length > 0
          ? `期間外の給油ログ ${nextLinkedIds.length} 件をこの旅へ連携しました`
          : '期間外の給油連携を更新しました',
        'success'
      );
      render();
    },
  });
}

function openEditTripOnlyFuelModal(trip, tripFuel) {
  const bike = state.bikes.find((b) => b.id === trip.bike_id);
  if (!bike) return;
  const tripId = trip.id;
  const stats = calculateBikeStats(bike, state.fuelLogs, state.maintenanceLogs, state.tripLogs);

  modals.openFuelModal({
    bike,
    log: tripFuel,
    latestOdometer: stats.latestOdometer,
    getOdoCandidates:
      bike.ownership_type === 'rental'
        ? (targetDate) =>
            buildOdoCandidatesForBike({
              bike,
              fuelLogs: state.fuelLogs,
              maintenanceLogs: state.maintenanceLogs,
              tripLogs: state.tripLogs,
              targetDate,
              mode: 'fuel',
            })
        : null,
    tripContext: {
      trip,
      isTripOnlyEdit: true,
    },
    onSave: async (payload, options = {}) => {
      const latestTrip = state.tripLogs.find((t) => t.id === tripId) || trip;
      const { spots, expenses, linkedFuels, tripOnlyFuels, costOverrides, distanceMeta, coverMeta } =
        splitTripSpotsAndExpenses(latestTrip);

      // 編集中に「給油履歴にも反映する」を ON に切り替えた場合：本体 fuel_logs へ追加し旅専用から移行
      if (options.syncToFuelHistory === true) {
        const created = await repo.createFuelLog(payload);
        upsertById(state.fuelLogs, created);
        const nextTripOnly = tripOnlyFuels.filter((tf) => String(tf.id) !== String(tripFuel.id));
        const dayKey = String(payload.recorded_at || '').slice(0, 10);
        const tStart = String(latestTrip.start_date || '');
        const tEnd = String(latestTrip.end_date || tStart);
        const isOutOfRange = Boolean(dayKey && tStart && (dayKey < tStart || dayKey > tEnd));
        const nextLinked =
          isOutOfRange && !linkedFuels.some((lf) => String(lf.fuel_log_id) === String(created.id))
            ? [
                ...linkedFuels,
                { id: `link-fuel-${created.id}`, entry_type: 'linked_fuel', fuel_log_id: String(created.id) },
              ]
            : linkedFuels;
        const updatedTrip = await repo.updateTripSpots(
          tripId,
          rebuildTripSpotsWithPatch(latestTrip, {
            linkedFuels: nextLinked,
            tripOnlyFuels: nextTripOnly,
          }),
          []
        );
        upsertById(state.tripLogs, updatedTrip);
        if (payload.odometer != null && Number.isFinite(Number(payload.odometer))) {
          await syncLatestOdometerAcrossRecords({
            bikeId: bike.id,
            newOdo: Number(payload.odometer),
            recordedDate: dayKey,
            source: 'fuel',
          });
        }
        showToast('給油履歴にも反映し、この旅と連携しました', 'success');
        render();
        return;
      }

      const nextTripOnly = tripOnlyFuels.map((tf) =>
        String(tf.id) === String(tripFuel.id)
          ? {
              id: tripFuel.id,
              entry_type: 'trip_fuel',
              recorded_at: String(payload.recorded_at || '').slice(0, 10),
              odometer: payload.odometer,
              liters: payload.liters,
              amount: payload.amount,
              is_full_tank: payload.is_full_tank,
              fuel_type: payload.fuel_type,
              memo: payload.memo,
              author_id: tripFuel.author_id || state.user?.id || '',
              author_name: tripFuel.author_name || '',
            }
          : tf
      );
      const updated = await repo.updateTripSpots(
        tripId,
        rebuildTripSpotsWithPatch(latestTrip, { tripOnlyFuels: nextTripOnly }),
        []
      );
      upsertById(state.tripLogs, updated);
      showToast('旅専用の給油記録を更新しました', 'success');
      render();
    },
    onDelete: async (target) => {
      const latestTrip = state.tripLogs.find((t) => t.id === tripId) || trip;
      const { spots, expenses, linkedFuels, tripOnlyFuels, costOverrides, distanceMeta, coverMeta } =
        splitTripSpotsAndExpenses(latestTrip);
      const nextTripOnly = tripOnlyFuels.filter((tf) => String(tf.id) !== String(target.id));
      const updated = await repo.updateTripSpots(
        tripId,
        rebuildTripSpotsWithPatch(latestTrip, { tripOnlyFuels: nextTripOnly }),
        []
      );
      upsertById(state.tripLogs, updated);
      showToast('旅専用の給油記録を削除しました');
      render();
    },
  });
}

function openAddFuelModal(overrideBikeId = null, overrideDefaultDate = '', fromTrip = null) {
  const bike = overrideBikeId
    ? state.bikes.find((b) => b.id === overrideBikeId)
    : state.bikes.find((b) => b.id === state.activeBikeId) || state.bikes[0];
  if (!bike) return;
  const stats = calculateBikeStats(bike, state.fuelLogs, state.maintenanceLogs, state.tripLogs);
  const fullLogs = stats.fuelLogsDesc.filter(
    (l) => l.is_full_tank && l.odometer != null && Number.isFinite(Number(l.odometer))
  );
  const lastFullOdometer = fullLogs.length > 0 ? Number(fullLogs[0].odometer) : null;
  const rentalStartOdo = stats.isRental
    ? stats.rentalSummary.start_odo != null
      ? stats.rentalSummary.start_odo
      : Number(bike.initial_odometer) > 0
        ? Number(bike.initial_odometer)
        : null
    : null;
  const rentalStartDate = stats.isRental ? stats.rentalSummary.start_date || '' : '';

  const tripStatsForContext = fromTrip
    ? calculateTripStats(fromTrip, bike, state.fuelLogs, state.maintenanceLogs)
    : null;

  const tripContext = fromTrip
    ? {
        trip: fromTrip,
        existingBikeFuelLogs: stats.fuelLogsDesc,
        autoMatchedFuelIds: tripStatsForContext?.autoMatchedFuelIds || [],
        linkedFuelIds: tripStatsForContext?.linkedFuelIds || [],
        onLinkExistingFuel: async (existingFuelLog) => {
          await linkExistingFuelLogToTrip(fromTrip.id, existingFuelLog.id);
          showToast('既存の給油ログをこの旅へ連携しました', 'success');
          render();
        },
      }
    : null;

  modals.openFuelModal({
    bike,
    defaultDate: overrideDefaultDate,
    latestOdometer: stats.latestOdometer,
    lastFullOdometer,
    hasAnyFuelLog: stats.fuelLogsDesc.length > 0,
    rentalStartOdo,
    rentalStartDate,
    tripContext,
    // 所有車両は給油時ODOを空欄・プリセットなし、レンタル車両のみ開始/返却ODOのプリセット＆候補チップを表示
    getOdoCandidates: stats.isRental
      ? (targetDate) =>
          buildOdoCandidatesForBike({
            bike,
            fuelLogs: state.fuelLogs,
            maintenanceLogs: state.maintenanceLogs,
            tripLogs: state.tripLogs,
            targetDate,
            mode: 'fuel',
          })
      : null,
    onSave: async (payload, options = {}) => {
      // 旅ページから「給油履歴にも反映する」OFF で保存 → この旅専用としてのみ保存
      if (fromTrip && options.syncToFuelHistory === false) {
        const latestTrip = state.tripLogs.find((t) => t.id === fromTrip.id) || fromTrip;
        const { spots, expenses, linkedFuels, tripOnlyFuels, costOverrides, distanceMeta, coverMeta } =
          splitTripSpotsAndExpenses(latestTrip);
        const myProf = getProfileDisplay(state.user?.id, state.user?.email || '');
        const newTripFuel = {
          id: `tfuel-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          entry_type: 'trip_fuel',
          recorded_at: String(payload.recorded_at || '').slice(0, 10),
          odometer: payload.odometer,
          liters: payload.liters,
          amount: payload.amount,
          is_full_tank: payload.is_full_tank,
          fuel_type: payload.fuel_type,
          memo: payload.memo,
          author_id: state.user?.id || '',
          author_name: myProf.displayName,
        };
        const updated = await repo.updateTripSpots(
          fromTrip.id,
          rebuildTripSpotsWithPatch(fromTrip, {
            tripOnlyFuels: [...tripOnlyFuels, newTripFuel],
          }),
          []
        );
        upsertById(state.tripLogs, updated);
        showToast('旅専用の給油を記録しました（給油履歴には未反映）', 'success');
        render();
        return;
      }

      const prevLatestOdo = stats.latestOdometer;
      if (options.autoBaseline) {
        const baseCreated = await repo.createFuelLog({
          bike_id: bike.id,
          recorded_at: options.autoBaseline.recorded_at,
          odometer: options.autoBaseline.odometer,
          liters: 0,
          amount: 0,
          is_full_tank: true,
          fuel_type: options.autoBaseline.fuel_type || '',
          memo: '満タン貸出（自動基準点）',
        });
        upsertById(state.fuelLogs, baseCreated);
      }
      const created = await repo.createFuelLog(payload);
      upsertById(state.fuelLogs, created);

      // 旅ページから期間外の日付で新規給油を保存（給油履歴反映ON）した場合も確実にこの旅へ連携
      const dayKey = String(payload.recorded_at || '').slice(0, 10);
      let autoLinkedOutOfRange = false;
      if (fromTrip) {
        const tStart = String(fromTrip.start_date || '');
        const tEnd = String(fromTrip.end_date || tStart);
        if (dayKey && tStart && (dayKey < tStart || dayKey > tEnd)) {
          await linkExistingFuelLogToTrip(fromTrip.id, created.id);
          autoLinkedOutOfRange = true;
        }
      }

      let syncedParts = [];
      let odoAdvanced = false;
      if (payload.odometer != null && Number.isFinite(Number(payload.odometer))) {
        const resSync = await syncLatestOdometerAcrossRecords({
          bikeId: bike.id,
          newOdo: Number(payload.odometer),
          recordedDate: dayKey,
          source: 'fuel',
        });
        syncedParts = resSync.syncedParts || [];
        odoAdvanced = Number(payload.odometer) > prevLatestOdo;
      }
      const syncSuffix =
        syncedParts.length > 0
          ? `（${syncedParts.join('・')}も自動同期）`
          : autoLinkedOutOfRange
            ? '（期間外の給油としてこの旅へ連携）'
            : odoAdvanced
              ? `（車両ODOを ${formatNumber(payload.odometer, 1)} km に更新）`
              : '';
      const offlineSuffix = created?._offlineQueued ? '（オフライン保存済・復帰時に自動同期）' : '';
      showToast(
        options.autoBaseline
          ? `貸出時の基準点（0L）と給油を保存し、燃費を算出しました${syncSuffix}${offlineSuffix}`
          : Number(payload.liters) === 0
            ? `満タン開始の基準点（0L）を記録しました${syncSuffix}${offlineSuffix}`
            : `給油記録を保存しました${syncSuffix}${offlineSuffix}`,
        'success'
      );
      persistCurrentStateToIndexedDb();
      render();
    },
  });
}

async function createTripFromActiveRental(sessionId = '') {
  const ctx = getActiveBikeAndStats();
  if (!ctx || !ctx.stats.isRental) return;
  const sessions = Array.isArray(ctx.stats.rentalSummary.sessions)
    ? ctx.stats.rentalSummary.sessions
    : [];
  const r =
    (sessionId ? sessions.find((s) => s.id === sessionId) : null) ||
    sessions[0] ||
    ctx.stats.rentalSummary;
  if (!r.start_date) {
    showToast('先に「利用開始日」を保存してください', 'warn');
    return;
  }
  const existing = findMatchingTripForRental(ctx.bike, r);
  if (existing) {
    state.activeNav = 'trips';
    state.activeTripId = existing.id;
    render();
    return;
  }

  const defaultTitle =
    r.shop_name && !ctx.bike.name.includes('（')
      ? `${ctx.bike.name}（${r.shop_name}）`
      : ctx.bike.name;

  try {
    const isManualDist = r.distance_mode === 'manual' && r.manual_distance != null;
    const created = await repo.createTripLog({
      bike_id: ctx.bike.id,
      title: defaultTitle,
      start_date: r.start_date,
      end_date: r.end_date || r.start_date,
      start_odo: isManualDist ? null : r.start_odo,
      end_odo: isManualDist ? null : r.return_odo,
      route_url: '',
      toll_cost: 0,
      parking_cost: 0,
      memo: r.memo || '',
      spots: isManualDist
        ? [
            {
              id: 'trip-distance-meta',
              entry_type: 'distance_meta',
              distance_km: r.manual_distance,
            },
          ]
        : [],
    });
    upsertById(state.tripLogs, created);
    state.activeNav = 'trips';
    state.activeTripId = created.id;
    window.scrollTo({ top: 0, behavior: 'instant' });
    showToast('レンタル情報から旅ログを作成しました！高速・駐車代やスポットも記録できます', 'success');
    render();
  } catch (err) {
    showToast(`旅ログの作成に失敗しました: ${err.message}`, 'error');
  }
}

function openTripEditor(trip, { openCropImmediately = false } = {}) {
  const orderedVehicles = [
    ...getVehiclesByOwnership('owned'),
    ...getVehiclesByOwnership('rental'),
  ];
  // 招待された旅を編集する際、対象車両が他ユーザーの車両であればプルダウン選択肢へ安全に含める
  if (trip?.bike_id && !orderedVehicles.some((b) => b.id === trip.bike_id)) {
    const linkedBike = state.bikes.find((b) => b.id === trip.bike_id);
    if (linkedBike) orderedVehicles.unshift(linkedBike);
  }
  if (orderedVehicles.length === 0) {
    showToast('先に車両を登録してください', 'warn');
    return;
  }
  const rentalFirstId = getVehiclesByOwnership('rental')[0]?.id || '';
  const defaultBikeId =
    trip?.bike_id ||
    (state.tripFilterBikeId === '__rental__'
      ? rentalFirstId
      : state.tripFilterBikeId !== 'all'
        ? state.tripFilterBikeId
        : state.activeBikeId) ||
    orderedVehicles[0]?.id ||
    '';

  const parsedMeta = trip ? splitTripSpotsAndExpenses(trip) : null;
  const existingCoverPath = parsedMeta?.coverMeta?.photo_path || '';
  const existingCoverUrl = existingCoverPath
    ? getKeyCachedPhotoUrl(existingCoverPath) || getResolvedPhotoUrl(existingCoverPath)
    : '';
  const seenTimelinePaths = new Set();
  const timelinePhotos = (parsedMeta?.spots || [])
    .flatMap((s) =>
      getSpotPhotoPaths(s).map((p) => ({
        photo_path: p,
        url: getResolvedPhotoUrl(p) || getKeyCachedPhotoUrl(p),
        label: s.place_name || s.memo || 'タイムライン写真',
      }))
    )
    .filter((p) => {
      if (!p.url || seenTimelinePaths.has(p.photo_path)) return false;
      seenTimelinePaths.add(p.photo_path);
      return true;
    });

  modals.openTripModal({
    bikes: orderedVehicles,
    defaultBikeId,
    trip,
    isOwner: trip ? isTripOwner(trip) : true,
    existingCoverUrl,
    timelinePhotos,
    openCropImmediately,
    getOdoCandidates: (bikeId, targetDate, mode) => {
      const b = state.bikes.find((item) => item.id === bikeId);
      return buildOdoCandidatesForBike({
        bike: b,
        fuelLogs: state.fuelLogs,
        maintenanceLogs: state.maintenanceLogs,
        tripLogs: state.tripLogs,
        targetDate,
        mode,
      });
    },
    onSave: async (payload, coverOptions = {}) => {
      const targetBike = state.bikes.find((b) => b.id === payload.bike_id);
      const prevLatestOdo = targetBike
        ? calculateBikeStats(targetBike, state.fuelLogs, state.maintenanceLogs, state.tripLogs).latestOdometer
        : 0;

      let savedTrip;
      if (trip) {
        savedTrip = await repo.updateTripLog(trip.id, payload, {
          deferredCoverPhoto: coverOptions.deferredCoverPhoto || null,
          removedCoverPath: coverOptions.removedCoverPath || '',
        });
        upsertById(state.tripLogs, savedTrip);
      } else {
        savedTrip = await repo.createTripLog(payload, {
          deferredCoverPhoto: coverOptions.deferredCoverPhoto || null,
        });
        upsertById(state.tripLogs, savedTrip);
        state.activeTripId = savedTrip.id;
      }

      const syncOdo =
        payload.end_odo != null
          ? Number(payload.end_odo)
          : payload.start_odo != null
            ? Number(payload.start_odo)
            : null;
      const { syncedParts } =
        syncOdo != null
          ? await syncLatestOdometerAcrossRecords({
              bikeId: payload.bike_id,
              newOdo: syncOdo,
              recordedDate: payload.end_date || payload.start_date,
              source: 'trip',
            })
          : { syncedParts: [] };
      const odoAdvanced = syncOdo != null && Number.isFinite(syncOdo) && syncOdo > prevLatestOdo;
      const syncSuffix =
        syncedParts.length > 0
          ? `（${syncedParts.join('・')}も自動同期）`
          : odoAdvanced
            ? `（車両ODOも ${formatNumber(syncOdo, 1)} km に更新）`
            : '';

      const offlineSuffix = savedTrip?._offlineQueued ? '（オフライン保存済・復帰時に自動同期）' : '';
      showToast(
        (trip
          ? `旅「${savedTrip.title}」を更新しました${syncSuffix}`
          : `旅「${savedTrip.title}」を記録しました${syncSuffix}`) + offlineSuffix,
        'success'
      );
      persistCurrentStateToIndexedDb();
      await hydratePhotoUrls();
      render();
    },
    onDelete: async (target) => {
      const res = await repo.deleteTripLog(target);
      state.tripLogs = state.tripLogs.filter((t) => t.id !== target.id);
      if (state.activeTripId === target.id) {
        state.activeTripId = null;
      }
      persistCurrentStateToIndexedDb();
      showToast(
        `旅「${target.title}」を削除しました${res?._offlineQueued ? '（オフライン保存済）' : ''}`
      );
      render();
    },
  });
}

async function clearTripCostOverride(tripId, expenseType = 'toll') {
  const latestTrip = state.tripLogs.find((t) => t.id === tripId);
  if (!latestTrip) return;
  const isFuel = expenseType === 'fuel';
  const isParking = expenseType === 'parking';
  const isRental = expenseType === 'rental';
  const { spots, expenses, linkedFuels, tripOnlyFuels, costOverrides, distanceMeta, coverMeta } =
    splitTripSpotsAndExpenses(latestTrip);
  const nextOverrides = costOverrides.filter((ov) => ov.cost_type !== expenseType);

  const patchColumns = {};
  if (isParking) {
    patchColumns.parking_cost = expenses
      .filter((ex) => ex.expense_type === 'parking')
      .reduce((sum, ex) => sum + (Number(ex.amount) || 0), 0);
  } else if (!isFuel && !isRental) {
    patchColumns.toll_cost = expenses
      .filter((ex) => ex.expense_type === 'toll')
      .reduce((sum, ex) => sum + (Number(ex.amount) || 0), 0);
  }

  try {
    const updated = await repo.updateTripExpenses(
      tripId,
      rebuildTripSpotsWithPatch(latestTrip, { costOverrides: nextOverrides }),
      patchColumns
    );
    upsertById(state.tripLogs, updated);
    const label = isFuel ? 'ガソリン代' : isRental ? 'レンタル料金' : isParking ? '駐車場代' : '高速・有料道路';
    showToast(
      isRental
        ? `${label}の上書きを解除し、車両の基本料金に戻しました`
        : isFuel
          ? `${label}の手入力を解除し、給油ログの自動集計に戻しました`
          : `${label}の手入力を解除し、下の個別入力の合算に戻しました`,
      'success'
    );
    render();
  } catch (err) {
    showToast(`解除エラー: ${err.message}`, 'error');
  }
}

function openTripCostTotalEditor(trip, expenseType = 'toll') {
  const tripId = trip.id;
  const bike = state.bikes.find((b) => b.id === trip.bike_id) || null;
  const stats = calculateTripStats(trip, bike, state.fuelLogs, state.maintenanceLogs);
  const isFuel = expenseType === 'fuel';
  const isParking = expenseType === 'parking';
  const isRental = expenseType === 'rental';
  const currentTotal = isFuel
    ? stats.tripFuelCost
    : isRental
      ? stats.rentalFee
      : isParking
        ? stats.parkingCost
        : stats.tollCost;
  const autoTotal = isFuel
    ? stats.fuelCostFromLogs
    : isRental
      ? stats.baseRentalFee
      : isParking
        ? stats.parkingFromItems
        : stats.tollFromItems;
  const itemCount = isFuel
    ? stats.tripFuelCount
    : isRental
      ? 0
      : isParking
        ? stats.parkingItemCount
        : stats.tollItemCount;
  const isOverridden = isFuel
    ? stats.hasFuelOverride
    : isRental
      ? stats.hasRentalOverride
      : isParking
        ? stats.hasParkingOverride
        : stats.hasTollOverride;

  modals.openTripCostTotalModal({
    trip,
    bike,
    expenseType,
    currentTotal,
    autoTotal,
    itemCount,
    isOverridden,
    onClearOverride: async () => {
      await clearTripCostOverride(tripId, expenseType);
    },
    onSave: async (totalAmount) => {
      // 空欄で保存した場合は手入力上書きを解除して自動集計／個別合算／基本料金へ戻す
      if (totalAmount === null) {
        await clearTripCostOverride(tripId, expenseType);
        return;
      }

      const latestTrip = state.tripLogs.find((t) => t.id === tripId) || trip;
      const { spots, expenses, linkedFuels, tripOnlyFuels, costOverrides, distanceMeta, coverMeta } =
        splitTripSpotsAndExpenses(latestTrip);
      // 個別明細（expenses）は一切消さず保留のまま保持し、cost_override のみ更新して優先させる
      const nextOverrides = [
        ...costOverrides.filter((ov) => ov.cost_type !== expenseType),
        {
          id: `cost-override-${expenseType}`,
          entry_type: 'cost_override',
          cost_type: expenseType,
          amount: Math.max(0, Number(totalAmount) || 0),
        },
      ];
      const patchColumns =
        isFuel || isRental
          ? {}
          : isParking
            ? { parking_cost: totalAmount }
            : { toll_cost: totalAmount };

      const updated = await repo.updateTripExpenses(
        tripId,
        rebuildTripSpotsWithPatch(latestTrip, { costOverrides: nextOverrides }),
        patchColumns
      );
      upsertById(state.tripLogs, updated);
      const label = isFuel ? 'ガソリン代' : isRental ? 'レンタル料金' : isParking ? '駐車場代' : '高速・有料道路';
      showToast(`${label}の合計金額を優先設定しました`, 'success');
      render();
    },
  });
}

function openTripExpenseEditor(trip, expense = null, defaultType = 'toll') {
  const tripId = trip.id;
  const bike = state.bikes.find((b) => b.id === trip.bike_id) || null;
  const { splitConfig } = splitTripSpotsAndExpenses(trip);
  const splitMembers = normalizeSplitConfig(splitConfig).members;

  modals.openTripExpenseModal({
    trip,
    bike,
    expense,
    defaultType: normalizeTripExpenseType(defaultType),
    splitMembers,
    onSave: async (item) => {
      const latestTrip = state.tripLogs.find((t) => t.id === tripId) || trip;
      const { expenses, costOverrideMap } = splitTripSpotsAndExpenses(latestTrip);
      let nextExpenses = [...expenses];
      const myProf = getProfileDisplay(state.user?.id, state.user?.email || '');

      // 高速・駐車の明細がまだ0件で、手入力上書きではなくレガシー合計だけ入っている場合は自動引き継ぎ
      if (
        !expense &&
        (item.expense_type === 'toll' || item.expense_type === 'parking') &&
        costOverrideMap[item.expense_type] == null
      ) {
        const sameTypeCount = nextExpenses.filter((ex) => ex.expense_type === item.expense_type).length;
        if (sameTypeCount === 0) {
          const legacyVal =
            item.expense_type === 'parking'
              ? Math.max(0, Number(latestTrip.parking_cost) || 0)
              : Math.max(0, Number(latestTrip.toll_cost) || 0);
          if (legacyVal > 0) {
            nextExpenses.push({
              id: `exp-legacy-${item.expense_type}-${Date.now()}`,
              entry_type: 'expense',
              expense_type: item.expense_type,
              date: latestTrip.start_date || '',
              label: item.expense_type === 'parking' ? '駐車場代（合計入力分）' : '高速・有料道路（合計入力分）',
              amount: legacyVal,
              author_id: latestTrip.user_id || '',
            });
          }
        }
      }

      if (expense) {
        nextExpenses = nextExpenses.map((ex) =>
          String(ex.id) === String(expense.id)
            ? {
                ...item,
                id: expense.id,
                author_id: expense.author_id || state.user?.id || '',
                author_name: expense.author_name || myProf.displayName,
                created_at: expense.created_at || new Date().toISOString(),
              }
            : ex
        );
      } else {
        nextExpenses.push({
          ...item,
          id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          author_id: state.user?.id || '',
          author_name: myProf.displayName,
          created_at: new Date().toISOString(),
        });
      }

      const patchColumns = {};
      const affectedTypes = new Set([item.expense_type]);
      if (expense?.expense_type) affectedTypes.add(expense.expense_type);
      for (const t of affectedTypes) {
        if (t !== 'toll' && t !== 'parking') continue;
        if (costOverrideMap[t] != null) {
          if (t === 'parking') patchColumns.parking_cost = costOverrideMap[t];
          else patchColumns.toll_cost = costOverrideMap[t];
        } else {
          const sum = nextExpenses
            .filter((ex) => ex.expense_type === t)
            .reduce((acc, ex) => acc + (Number(ex.amount) || 0), 0);
          if (t === 'parking') patchColumns.parking_cost = sum;
          else patchColumns.toll_cost = sum;
        }
      }

      const updated = await repo.updateTripExpenses(
        tripId,
        rebuildTripSpotsWithPatch(latestTrip, { expenses: nextExpenses }),
        patchColumns
      );
      upsertById(state.tripLogs, updated);
      persistCurrentStateToIndexedDb();
      const catMeta = TRIP_EXPENSE_CATEGORY_MAP[item.expense_type] || TRIP_EXPENSE_CATEGORIES[0];
      const isTargetHeld =
        (item.expense_type === 'toll' || item.expense_type === 'parking') &&
        costOverrideMap[item.expense_type] != null;
      const offlineSuffix = updated?._offlineQueued ? '（オフライン保存済）' : '';
      showToast(
        (isTargetHeld
          ? `${catMeta.fullLabel}を保存しました（合計手入力が優先中のため保留中）`
          : expense
            ? `${catMeta.fullLabel}を更新しました`
            : `${catMeta.fullLabel}を記録しました`) + offlineSuffix,
        'success'
      );
      render();
    },
    onDelete: async (target) => {
      const latestTrip = state.tripLogs.find((t) => t.id === tripId) || trip;
      const { expenses, costOverrideMap } = splitTripSpotsAndExpenses(latestTrip);
      const nextExpenses = expenses.filter((ex) => String(ex.id) !== String(target.id));
      const targetType = normalizeTripExpenseType(target.expense_type);
      const patchColumns = {};
      if (targetType === 'toll' || targetType === 'parking') {
        const effectiveVal =
          costOverrideMap[targetType] != null
            ? costOverrideMap[targetType]
            : nextExpenses
                .filter((ex) => ex.expense_type === targetType)
                .reduce((acc, ex) => acc + (Number(ex.amount) || 0), 0);
        if (targetType === 'parking') patchColumns.parking_cost = effectiveVal;
        else patchColumns.toll_cost = effectiveVal;
      }

      const updated = await repo.updateTripExpenses(
        tripId,
        rebuildTripSpotsWithPatch(latestTrip, { expenses: nextExpenses }),
        patchColumns
      );
      upsertById(state.tripLogs, updated);
      persistCurrentStateToIndexedDb();
      showToast(`「${target.label || '費用'}」を削除しました`);
      render();
    },
  });
}

async function quickAddTripExpense(trip, categoryId, amount) {
  const tripId = trip.id;
  const latestTrip = state.tripLogs.find((t) => t.id === tripId) || trip;
  const bike = state.bikes.find((b) => b.id === latestTrip.bike_id) || null;
  const currency = bike?.currency || 'JPY';
  const catType = normalizeTripExpenseType(categoryId);
  const catMeta = TRIP_EXPENSE_CATEGORY_MAP[catType] || TRIP_EXPENSE_CATEGORIES[0];
  const { expenses, costOverrideMap, splitConfig } = splitTripSpotsAndExpenses(latestTrip);
  const members = normalizeSplitConfig(splitConfig).members;
  const myProf = getProfileDisplay(state.user?.id, state.user?.email || '');
  const nowDate = new Date();
  const todayStr = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, '0')}-${String(nowDate.getDate()).padStart(2, '0')}`;
  const defaultDate =
    todayStr >= (latestTrip.start_date || '') && todayStr <= (latestTrip.end_date || todayStr)
      ? todayStr
      : latestTrip.end_date || latestTrip.start_date || todayStr;

  const newEntry = {
    id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    entry_type: 'expense',
    expense_type: catType,
    date: defaultDate,
    label: catMeta.fullLabel,
    amount: Math.max(0, Number(amount) || 0),
    ...(members.length >= 2
      ? {
          paid_by: members[0].id,
          split_between: members.map((m) => m.id),
        }
      : {}),
    author_id: state.user?.id || '',
    author_name: myProf.displayName,
    created_at: new Date().toISOString(),
  };
  const nextExpenses = [...expenses, newEntry];
  const patchColumns = {};
  if ((catType === 'toll' || catType === 'parking') && costOverrideMap[catType] == null) {
    const sum = nextExpenses
      .filter((ex) => ex.expense_type === catType)
      .reduce((acc, ex) => acc + (Number(ex.amount) || 0), 0);
    if (catType === 'parking') patchColumns.parking_cost = sum;
    else patchColumns.toll_cost = sum;
  }

  try {
    const updated = await repo.updateTripExpenses(
      tripId,
      rebuildTripSpotsWithPatch(latestTrip, { expenses: nextExpenses }),
      patchColumns
    );
    upsertById(state.tripLogs, updated);
    persistCurrentStateToIndexedDb();
    showToast(`${catMeta.icon} ${catMeta.label} ${formatCurrency(amount, currency)} を記録しました`, 'success');
    render();
  } catch (err) {
    showToast(`記録エラー: ${err.message}`, 'error');
  }
}

async function updateTripSplitConfig(trip, updater) {
  const tripId = trip.id;
  const latestTrip = state.tripLogs.find((t) => t.id === tripId) || trip;
  const { splitConfig } = splitTripSpotsAndExpenses(latestTrip);
  const currentCfg = normalizeSplitConfig(splitConfig);
  const nextCfg = normalizeSplitConfig(updater(currentCfg));
  try {
    const updated = await repo.updateTripExpenses(
      tripId,
      rebuildTripSpotsWithPatch(latestTrip, { splitConfig: nextCfg }),
      {}
    );
    upsertById(state.tripLogs, updated);
    persistCurrentStateToIndexedDb();
    render();
  } catch (err) {
    showToast(`割り勘設定の保存エラー: ${err.message}`, 'error');
  }
}

async function addTripSplitMember(trip, rawName) {
  const name = String(rawName || '').trim().slice(0, 24);
  if (!name) return;
  const myProf = getProfileDisplay(state.user?.id, state.user?.email || '');
  const selfName = (myProf.displayName || '自分').slice(0, 24);

  await updateTripSplitConfig(trip, (cfg) => {
    const members = [...cfg.members];
    // 最初の相手を追加する際、自分自身を先頭メンバーとして自動追加
    if (members.length === 0 && name !== selfName) {
      members.push({ id: 'me', name: selfName, is_self: true });
    }
    if (members.some((m) => m.name === name)) {
      showToast(`「${name}」はすでに追加されています`, 'warn');
      return cfg;
    }
    members.push({
      id: `mem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name,
    });
    return {
      ...cfg,
      members,
      fuel_paid_by: cfg.fuel_paid_by || members[0].id,
      rental_paid_by: cfg.rental_paid_by || members[0].id,
    };
  });
  showToast(`「${name}」を旅メンバーに追加しました`, 'success');
}

async function removeTripSplitMember(trip, memberId) {
  await updateTripSplitConfig(trip, (cfg) => {
    const target = cfg.members.find((m) => m.id === memberId);
    const nextMembers = cfg.members.filter((m) => m.id !== memberId);
    const fallbackId = nextMembers[0]?.id || 'me';
    if (target) showToast(`「${target.name}」を削除しました`);
    return {
      ...cfg,
      members: nextMembers,
      fuel_paid_by: nextMembers.some((m) => m.id === cfg.fuel_paid_by) ? cfg.fuel_paid_by : fallbackId,
      rental_paid_by: nextMembers.some((m) => m.id === cfg.rental_paid_by)
        ? cfg.rental_paid_by
        : fallbackId,
      fuel_split_between: cfg.fuel_split_between.filter((id) => id !== memberId),
      rental_split_between: cfg.rental_split_between.filter((id) => id !== memberId),
    };
  });
}

async function copyTripSettlementText(trip) {
  const bike = state.bikes.find((b) => b.id === trip.bike_id) || null;
  const currency = bike?.currency || 'JPY';
  const stats = calculateTripStats(trip, bike, state.fuelLogs, state.maintenanceLogs, {
    exchangeRates: state.settings.exchangeRates,
  });
  const settlement = calculateTripSettlement(stats);
  const periodLabel = formatTripPeriod(stats.startDate, stats.endDate, stats.days);

  const lines = [
    `【${trip.title}】精算まとめ`,
    periodLabel ? `日程: ${periodLabel}` : '',
    `割り勘対象合計: ${formatCurrency(Math.round(settlement.totalSplitAmount), currency)}（${settlement.members.length}人 / 目安 ${formatCurrency(Math.round(settlement.perPersonAverage), currency)}/人）`,
    '',
    '■ 精算リスト（最小回数）',
  ].filter((l) => l !== '');

  if (settlement.transfers.length === 0) {
    lines.push('・精算が必要な貸し借りはありません');
  } else {
    for (const tr of settlement.transfers) {
      const doneTag = tr.settled ? ' [済]' : '';
      lines.push(`・${tr.fromName} → ${tr.toName} に ${formatCurrency(tr.amount, currency)}${doneTag}`);
    }
  }

  const text = lines.join('\n');
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    showToast('精算結果をクリップボードにコピーしました', 'success');
  } catch {
    showToast('コピーに失敗しました', 'error');
  }
}

function openTripSpotEditor(trip, spot) {
  const tripId = trip.id;
  const existingPhotos = spot
    ? getSpotPhotoPaths(spot).map((path) => ({
        path,
        url: getResolvedPhotoUrl(path) || (path.startsWith('data:') ? path : ''),
      }))
    : [];
  const { spots: allTripSpots, coverMeta: tripCoverMeta } = splitTripSpotsAndExpenses(trip);
  const existingTripPhotoMap = new Map();
  if (tripCoverMeta?.photo_path) {
    const cp = String(tripCoverMeta.photo_path).trim();
    existingTripPhotoMap.set(cp, {
      path: cp,
      url: getResolvedPhotoUrl(cp) || (cp.startsWith('data:') ? cp : ''),
    });
  }
  for (const s of allTripSpots || []) {
    for (const p of getSpotPhotoPaths(s)) {
      if (!existingTripPhotoMap.has(p)) {
        existingTripPhotoMap.set(p, {
          path: p,
          url: getResolvedPhotoUrl(p) || (p.startsWith('data:') ? p : ''),
        });
      }
    }
  }
  const existingTripPhotos = Array.from(existingTripPhotoMap.values());

  modals.openTripSpotModal({
    trip,
    spot,
    existingPhotos,
    existingTripPhotos,
    onNotify: (msg, type = 'warn') => showToast(msg, type),
    onSave: async (item, photoOptions = {}) => {
      const latestTrip = state.tripLogs.find((t) => t.id === tripId) || trip;
      const { spots: list, expenses, linkedFuels, tripOnlyFuels, costOverrides, distanceMeta, coverMeta } =
        splitTripSpotsAndExpenses(latestTrip);
      const myProf = getProfileDisplay(state.user?.id, state.user?.email || '');
      const nowIso = new Date().toISOString();

      const keptPaths = Array.isArray(photoOptions.keptPhotoPaths)
        ? photoOptions.keptPhotoPaths.map((p) => String(p || '').trim()).filter(Boolean)
        : [];
      const removedPaths = (Array.isArray(photoOptions.removedPhotoPaths)
        ? photoOptions.removedPhotoPaths
        : []
      ).filter((p) => p && p !== coverMeta?.photo_path);

      const photosToUpload = Array.isArray(photoOptions.newCompressedPhotos)
        ? photoOptions.newCompressedPhotos
        : [];
      const entryId = spot?.id || `spot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const deferredSpotPhotos = {};
      const finalPhotoPaths = [...keptPaths];
      const exifWaypointDrafts = [];

      for (let idx = 0; idx < photosToUpload.length; idx += 1) {
        const photo = photosToUpload[idx];
        const targetPhotoIdx = finalPhotoPaths.length;
        let pPath = '';
        try {
          pPath = await repo.uploadTripSpotPhoto(latestTrip.bike_id, tripId, photo);
        } catch (uploadErr) {
          if (isLikelyNetworkError(uploadErr)) {
            pPath = photo.dataUrl || '';
            deferredSpotPhotos[`${entryId}::${targetPhotoIdx}`] = photo;
          } else {
            throw uploadErr;
          }
        }
        if (pPath) {
          finalPhotoPaths.push(pPath);
          if (photo.exifGps && Number.isFinite(photo.exifGps.lat) && Number.isFinite(photo.exifGps.lng)) {
            exifWaypointDrafts.push({
              lat: photo.exifGps.lat,
              lng: photo.exifGps.lng,
              label: item.place_name || '',
              kind: 'spot',
              photo_id: pPath,
              taken_at: photo.takenAt || '',
              source: 'exif',
              memo: item.memo || '',
            });
          }
        }
      }

      const spotEntry = {
        id: entryId,
        place_name: item.place_name,
        memo: item.memo,
        photo_path: finalPhotoPaths[0] || '',
        photo_paths: finalPhotoPaths,
        author_id: spot?.author_id || state.user?.id || '',
        author_name: spot?.author_name || myProf.displayName,
        created_at: spot?.created_at || nowIso,
      };

      const nextSpots = spot
        ? list.map((s) => (String(s.id) === String(spot.id) ? spotEntry : s))
        : [...list, spotEntry];

      // EXIF GPS が検出された写真は自動で撮影時刻順のマップピン（source: 'exif'）として追加
      let nextRouteMeta = splitTripSpotsAndExpenses(latestTrip).routeMeta || null;
      if (exifWaypointDrafts.length > 0) {
        const bikeForTrip = state.bikes.find((b) => b.id === latestTrip.bike_id) || null;
        nextRouteMeta = addWaypointsToRoute(nextRouteMeta || {}, exifWaypointDrafts, {
          sortByTakenAt: true,
          bike: bikeForTrip,
        });
      }

      // 費用明細・期間外給油連携・旅専用給油・手入力上書き・手動走行距離・カバー画像・ルート情報をすべて保持して保存
      const hasDeferredPhotos = Object.keys(deferredSpotPhotos).length > 0;
      const combinedSpots = rebuildTripSpotsWithPatch(latestTrip, {
        spots: nextSpots,
        ...(exifWaypointDrafts.length > 0 ? { routeMeta: nextRouteMeta } : {}),
      });
      const updated = await repo.updateTripSpots(
        tripId,
        combinedSpots,
        removedPaths,
        {
          bikeId: latestTrip.bike_id,
          deferredSpotPhotos: hasDeferredPhotos ? deferredSpotPhotos : null,
        }
      );
      if (exifWaypointDrafts.length > 0 && nextRouteMeta) {
        try {
          const routeSynced = await repo.updateTripRoute(tripId, nextRouteMeta, combinedSpots);
          upsertById(state.tripLogs, routeSynced);
        } catch {
          upsertById(state.tripLogs, updated);
        }
      } else {
        upsertById(state.tripLogs, updated);
      }
      persistCurrentStateToIndexedDb();
      await hydratePhotoUrls();
      const offlineSuffix = updated?._offlineQueued ? '（オフライン保存済・復帰時に自動同期）' : '';
      const gpsAddedSuffix =
        exifWaypointDrafts.length > 0 ? `（📍マップに ${exifWaypointDrafts.length} ピン自動追加）` : '';
      showToast(
        (spot
          ? item.place_name
            ? `「${item.place_name}」を更新しました`
            : '投稿を更新しました'
          : finalPhotoPaths.length > 1
            ? `${finalPhotoPaths.length}枚の写真を1つの投稿にまとめて追加しました`
            : item.place_name
              ? `「${item.place_name}」をタイムラインに投稿しました`
              : '写真をタイムラインに投稿しました') +
          gpsAddedSuffix +
          offlineSuffix,
        'success'
      );
      render();
    },
    onDelete: async (target) => {
      const latestTrip = state.tripLogs.find((t) => t.id === tripId) || trip;
      const { spots: list, expenses, linkedFuels, tripOnlyFuels, costOverrides, distanceMeta, coverMeta } =
        splitTripSpotsAndExpenses(latestTrip);
      const nextSpots = list.filter((s) => String(s.id) !== String(target.id));
      const removed = getSpotPhotoPaths(target).filter((p) => p && p !== coverMeta?.photo_path);
      const updated = await repo.updateTripSpots(
        tripId,
        rebuildTripSpotsWithPatch(latestTrip, { spots: nextSpots }),
        removed
      );
      upsertById(state.tripLogs, updated);
      showToast(target.place_name ? `「${target.place_name}」を削除しました` : '投稿を削除しました');
      render();
    },
  });
}

async function moveTripSpot(trip, index, direction) {
  const { spots: list, expenses, linkedFuels, tripOnlyFuels, costOverrides, distanceMeta, coverMeta } =
    splitTripSpotsAndExpenses(trip);
  const nextIndex = index + direction;
  if (nextIndex < 0 || nextIndex >= list.length) return;
  const [moved] = list.splice(index, 1);
  list.splice(nextIndex, 0, moved);
  try {
    const updated = await repo.updateTripSpots(
      trip.id,
      rebuildTripSpotsWithPatch(trip, { spots: list }),
      []
    );
    upsertById(state.tripLogs, updated);
    render();
  } catch (err) {
    showToast(`並び替えエラー: ${err.message}`, 'error');
  }
}

function openEditFuelModal(log) {
  const bike = state.bikes.find((b) => b.id === log.bike_id);
  if (!bike) return;
  const stats = calculateBikeStats(bike, state.fuelLogs, state.maintenanceLogs, state.tripLogs);

  modals.openFuelModal({
    bike,
    log,
    latestOdometer: stats.latestOdometer,
    getOdoCandidates: stats.isRental
      ? (targetDate) =>
          buildOdoCandidatesForBike({
            bike,
            fuelLogs: state.fuelLogs,
            maintenanceLogs: state.maintenanceLogs,
            tripLogs: state.tripLogs,
            targetDate,
            mode: 'fuel',
          })
      : null,
    onSave: async (payload) => {
      const updated = await repo.updateFuelLog(log.id, payload);
      upsertById(state.fuelLogs, updated);
      let syncedParts = [];
      if (payload.odometer != null && Number.isFinite(Number(payload.odometer))) {
        const resSync = await syncLatestOdometerAcrossRecords({
          bikeId: bike.id,
          newOdo: Number(payload.odometer),
          recordedDate: String(payload.recorded_at || '').slice(0, 10),
          source: 'fuel',
        });
        syncedParts = resSync.syncedParts || [];
      }
      const offlineSuffix = updated?._offlineQueued ? '（オフライン保存済・復帰時に自動同期）' : '';
      showToast(
        (syncedParts.length > 0
          ? `給油記録を更新しました（${syncedParts.join('・')}も自動同期）`
          : '給油記録を更新しました') + offlineSuffix,
        'success'
      );
      persistCurrentStateToIndexedDb();
      render();
    },
    onDelete: async (target) => {
      const res = await repo.deleteFuelLog(target.id);
      state.fuelLogs = state.fuelLogs.filter((l) => l.id !== target.id);
      persistCurrentStateToIndexedDb();
      showToast(res?._offlineQueued ? '給油記録を削除しました（オフライン保存済）' : '給油記録を削除しました');
      render();
    },
  });
}

async function applyBikeCarePatch(bikeId, partial) {
  const updated = await repo.patchBikeCare(bikeId, partial);
  const idx = state.bikes.findIndex((b) => b.id === bikeId);
  if (idx >= 0) state.bikes[idx] = { ...state.bikes[idx], ...updated };
  persistCurrentStateToIndexedDb();
  return idx >= 0 ? state.bikes[idx] : updated;
}

function openBikeShowcaseEditor(bike) {
  if (!bike) return;
  modals.openBikeShowcaseModal({
    bike,
    onSave: async (patch) => {
      const updated = await applyBikeCarePatch(bike.id, patch);
      const offlineSuffix = updated?._offlineQueued ? '（オフライン保存済）' : '';
      showToast(`「${bike.name}」のショーケースを保存しました${offlineSuffix}`, 'success');
      render();
    },
  });
}

function openShowcaseLightbox(bike, photoList, startIndex = 0, { isBestShotContext = false } = {}) {
  if (!bike || !Array.isArray(photoList) || !photoList.length) return;
  const mutableList = [...photoList];
  const bikeId = bike.id;

  const getLatestBike = () => state.bikes.find((b) => b.id === bikeId) || bike;

  const buildCaption = (ph) => {
    if (!ph) return '';
    if (ph.source === 'trip') {
      return ph.tripTitle || ph.caption || '';
    }
    return '';
  };

  lightbox.open(
    mutableList.map((p) => p.url),
    startIndex,
    buildCaption(mutableList[startIndex]),
    {
      getCaption: (idx) => buildCaption(mutableList[idx]),
      getDateInfo: (idx) => {
        const ph = mutableList[idx];
        if (!ph) return null;
        return {
          date: ph.date || '',
          editable: true,
        };
      },
      onUpdateDate: async (idx, nextDate) => {
        const ph = mutableList[idx];
        if (!ph) return;
        const ok = await updateShowcasePhotoDate(getLatestBike(), ph, nextDate);
        if (ok) {
          mutableList[idx] = { ...ph, date: nextDate };
        }
      },
      getToolbarState: (idx) => {
        const ph = mutableList[idx];
        if (!ph) return null;
        const latestBike = getLatestBike();
        const { starredSet, pinnedSet } = resolveShowcaseGalleryData(latestBike);
        const isStarred = starredSet.has(ph.id);
        const isPinned = pinnedSet.has(ph.id);
        const deleteDisabledReason =
          ph.source === 'trip'
            ? '旅の写真は旅詳細から削除できます'
            : ph.isCover || ph.source === 'cover'
              ? '車両カバー写真は車両編集から変更できます'
              : 'この写真は削除できません';
        return {
          showStar: true,
          isStarred,
          showPin: Boolean(isBestShotContext || isStarred),
          isPinned,
          showAdjust: Boolean(isPinned),
          showDelete: true,
          canDelete: Boolean(ph.deletable),
          deleteDisabledReason,
        };
      },
      onToggleStar: async (idx) => {
        const ph = mutableList[idx];
        if (!ph) return;
        await toggleShowcasePhotoStar(getLatestBike(), ph.id);
      },
      onTogglePin: async (idx) => {
        const ph = mutableList[idx];
        if (!ph) return;
        await toggleShowcasePhotoFixedPin(getLatestBike(), ph.id);
      },
      onAdjustPosition: async (idx) => {
        const ph = mutableList[idx];
        if (!ph) return;
        openShowcasePhotoPositionEditor(getLatestBike(), ph);
      },
      onDelete: async (idx) => {
        const ph = mutableList[idx];
        if (!ph) return;
        if (!ph.deletable) {
          const msg =
            ph.source === 'trip'
              ? '旅の写真は旅詳細から削除できます'
              : '車両カバー写真は車両編集から変更できます';
          showToast(msg, 'info');
          return;
        }
        const ok = await deleteShowcasePhotos(getLatestBike(), [ph], { exitSelectModeOnDone: false });
        if (ok) {
          mutableList.splice(idx, 1);
          lightbox.removeAt(idx);
        }
      },
    }
  );
}

function openBulkShowcaseDateEditor(bike, selectedPhotos = []) {
  if (!bike || !selectedPhotos.length) return;
  const dates = selectedPhotos
    .map((p) => String(p.date || '').trim())
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  let initialDate = '';
  if (dates.length > 0) {
    const unique = [...new Set(dates)];
    initialDate = unique.length === 1 ? unique[0] : [...dates].sort((a, b) => b.localeCompare(a))[0];
  } else {
    const now = new Date();
    initialDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }

  modals.openBulkPhotoDateModal({
    count: selectedPhotos.length,
    initialDate,
    onSave: async (nextDate) => bulkUpdateShowcasePhotoDate(bike, selectedPhotos, nextDate),
  });
}

async function bulkUpdateShowcasePhotoDate(bike, targetPhotos = [], nextDate = '') {
  if (!bike || !targetPhotos.length || !/^\d{4}-\d{2}-\d{2}$/.test(String(nextDate || ''))) {
    return false;
  }
  const latest = state.bikes.find((b) => b.id === bike.id) || bike;
  const profile = normalizeShowcaseProfile(latest.showcase_profile || {});

  const targetKeySet = new Set();
  const nextPhotoDates = { ...(profile.photo_dates || {}) };
  for (const ph of targetPhotos) {
    targetKeySet.add(ph.id);
    if (ph.path) targetKeySet.add(ph.path);
    if (ph.dedupKey) targetKeySet.add(ph.dedupKey);
    for (const a of ph.aliasIds || []) targetKeySet.add(a);

    nextPhotoDates[ph.id] = nextDate;
    if (ph.dedupKey && ph.dedupKey !== ph.id) {
      nextPhotoDates[ph.dedupKey] = nextDate;
    }
  }

  const nextUploaded = (profile.uploaded_photos || []).map((up) => {
    const uid = String(up.id || up.path || '').trim();
    const upPath = String(up.path || '').trim();
    const matched =
      targetKeySet.has(uid) ||
      targetKeySet.has(upPath) ||
      targetKeySet.has(normalizePhotoDedupKey(upPath));
    return matched ? { ...up, date: nextDate } : up;
  });

  try {
    // 撮影日フィールドのみを1回で安全に一括保存（ベストショット・固定3枚・位置調整データは完全維持）
    await applyBikeCarePatch(latest.id, {
      showcase_profile: {
        ...profile,
        uploaded_photos: nextUploaded,
        photo_dates: nextPhotoDates,
      },
    });
    state.showcaseGallerySelectMode = false;
    state.showcaseGallerySelectedIds.clear();
    showToast(`${targetPhotos.length}枚の日付を ${nextDate.replace(/-/g, '/')} に変更しました`, 'success');
    render();
    return true;
  } catch (err) {
    showToast(`日付の一括変更に失敗しました: ${err.message}`, 'error');
    return false;
  }
}

async function updateShowcasePhotoDate(bike, ph, nextDate) {
  if (!bike || !ph || !/^\d{4}-\d{2}-\d{2}$/.test(String(nextDate || ''))) return false;
  const latest = state.bikes.find((b) => b.id === bike.id) || bike;
  const profile = normalizeShowcaseProfile(latest.showcase_profile || {});

  const nextUploaded = (profile.uploaded_photos || []).map((up) => {
    const uid = String(up.id || up.path || '').trim();
    const upPath = String(up.path || '').trim();
    const isMatch =
      uid === ph.id ||
      upPath === ph.path ||
      (ph.dedupKey && normalizePhotoDedupKey(upPath) === ph.dedupKey);
    return isMatch ? { ...up, date: nextDate } : up;
  });

  const nextPhotoDates = { ...(profile.photo_dates || {}) };
  nextPhotoDates[ph.id] = nextDate;
  if (ph.dedupKey && ph.dedupKey !== ph.id) {
    nextPhotoDates[ph.dedupKey] = nextDate;
  }

  try {
    await applyBikeCarePatch(latest.id, {
      showcase_profile: {
        ...profile,
        uploaded_photos: nextUploaded,
        photo_dates: nextPhotoDates,
      },
    });
    showToast(`日付を ${nextDate.replace(/-/g, '/')} に更新しました`, 'success');
    render();
    return true;
  } catch (err) {
    showToast(`日付の保存に失敗しました: ${err.message}`, 'error');
    return false;
  }
}

function openShowcasePhotoPositionEditor(bike, ph) {
  if (!bike || !ph) return;
  const latest = state.bikes.find((b) => b.id === bike.id) || bike;
  const { profile, shelfPhotos } = resolveShowcaseGalleryData(latest);
  const currentPos = getShowcasePhotoPosition(profile, ph);
  const shelfIdx = shelfPhotos.findIndex((p) => p.id === ph.id);
  const isWideSlot = shelfPhotos.length === 1 || (shelfPhotos.length === 3 && shelfIdx === 0);
  const aspectRatio = isWideSlot ? '16 / 9' : '4 / 3';
  const guideLabel = isWideSlot ? '表示される範囲（上段ワイド）' : '表示される範囲';

  modals.openImageCropDialog({
    imageUrl: ph.url,
    initialPosX: currentPos.x,
    initialPosY: currentPos.y,
    initialScale: currentPos.scale,
    shape: 'rect',
    aspectRatio,
    title: 'ベストショットの表示位置を調整',
    guideLabel,
    onApply: async ({ posX, posY, scale }) => {
      const freshBike = state.bikes.find((b) => b.id === latest.id) || latest;
      const freshProfile = normalizeShowcaseProfile(freshBike.showcase_profile || {});
      const nextPositions = { ...(freshProfile.photo_positions || {}) };
      const savedPos = {
        x: Math.round(posX),
        y: Math.round(posY),
        scale: Number(Number(scale).toFixed(2)),
      };
      nextPositions[ph.id] = savedPos;
      if (ph.dedupKey && ph.dedupKey !== ph.id) {
        nextPositions[ph.dedupKey] = savedPos;
      }
      try {
        await applyBikeCarePatch(freshBike.id, {
          showcase_profile: {
            ...freshProfile,
            photo_positions: nextPositions,
          },
        });
        render();
      } catch (err) {
        showToast(`表示位置の保存に失敗しました: ${err.message}`, 'error');
      }
    },
  });
}

async function toggleShowcasePhotoStar(bike, photoId) {
  const latest = state.bikes.find((b) => b.id === bike.id) || bike;
  const { profile, starredIds, pinnedIds } = resolveShowcaseGalleryData(latest);
  const isCurrentlyStarred = starredIds.includes(photoId);
  let nextStarred;
  let nextPinned = [...pinnedIds];
  let message;

  if (isCurrentlyStarred) {
    nextStarred = starredIds.filter((id) => id !== photoId);
    nextPinned = nextPinned.filter((id) => id !== photoId);
    message = 'ベストショットから外しました';
  } else {
    if (starredIds.length >= 60) {
      showToast('ベストショットは最大60枚まで登録できます', 'warn');
      return;
    }
    nextStarred = [photoId, ...starredIds];
    message = 'ベストショットに登録しました';
  }

  try {
    await applyBikeCarePatch(latest.id, {
      showcase_profile: {
        ...profile,
        showcase_photo_ids: nextStarred,
        pinned_photo_ids: nextPinned,
      },
    });
    render();
  } catch (err) {
    showToast(`ベストショットの保存に失敗しました: ${err.message}`, 'error');
  }
}

async function toggleShowcasePhotoFixedPin(bike, photoId) {
  const latest = state.bikes.find((b) => b.id === bike.id) || bike;
  const { profile, starredIds, pinnedIds } = resolveShowcaseGalleryData(latest);
  const isCurrentlyPinned = pinnedIds.includes(photoId);
  let nextStarred = [...starredIds];
  let nextPinned;
  let message;

  if (isCurrentlyPinned) {
    nextPinned = pinnedIds.filter((id) => id !== photoId);
    message = '先頭固定を解除しました';
  } else {
    if (pinnedIds.length >= 3) {
      showToast('固定は最大3枚までです。別の写真の固定を解除してください', 'warn');
      return;
    }
    if (!nextStarred.includes(photoId)) {
      nextStarred = [photoId, ...nextStarred].slice(0, 60);
    }
    nextPinned = [photoId, ...pinnedIds.filter((id) => id !== photoId)].slice(0, 3);
    message = `先頭に固定しました（${nextPinned.length} / 3）`;
  }

  try {
    await applyBikeCarePatch(latest.id, {
      showcase_profile: {
        ...profile,
        showcase_photo_ids: nextStarred,
        pinned_photo_ids: nextPinned,
      },
    });
    render();
  } catch (err) {
    showToast(`固定の保存に失敗しました: ${err.message}`, 'error');
  }
}

async function bulkSetShowcaseStar(bike, photoIds = [], add = true) {
  if (!photoIds.length) return;
  const latest = state.bikes.find((b) => b.id === bike.id) || bike;
  const { profile, starredIds, pinnedIds } = resolveShowcaseGalleryData(latest);
  const targetSet = new Set(photoIds);

  let nextStarred;
  let nextPinned = [...pinnedIds];
  let message;

  if (add) {
    const newlyAdded = photoIds.filter((id) => !starredIds.includes(id));
    nextStarred = [...newlyAdded, ...starredIds].slice(0, 60);
    message =
      newlyAdded.length > 0
        ? `${newlyAdded.length} 枚をベストショットに追加しました`
        : '選択した写真はすでにベストショットに登録されています';
  } else {
    const removedCount = starredIds.filter((id) => targetSet.has(id)).length;
    nextStarred = starredIds.filter((id) => !targetSet.has(id));
    nextPinned = nextPinned.filter((id) => !targetSet.has(id));
    message = `${removedCount} 枚をベストショットから解除しました`;
  }

  try {
    await applyBikeCarePatch(latest.id, {
      showcase_profile: {
        ...profile,
        showcase_photo_ids: nextStarred,
        pinned_photo_ids: nextPinned,
      },
    });
    state.showcaseGallerySelectMode = false;
    state.showcaseGallerySelectedIds.clear();
    render();
  } catch (err) {
    showToast(`一括更新に失敗しました: ${err.message}`, 'error');
  }
}

async function deleteShowcasePhotos(bike, targetPhotos = [], { exitSelectModeOnDone = false } = {}) {
  if (!bike || !targetPhotos.length) return false;
  const latest = state.bikes.find((b) => b.id === bike.id) || bike;

  const deletable = targetPhotos.filter((p) => p.deletable);
  const protectedTripCount = targetPhotos.filter((p) => p.source === 'trip').length;
  const protectedCoverCount = targetPhotos.filter((p) => !p.deletable && p.source !== 'trip').length;
  const protectedTotal = protectedTripCount + protectedCoverCount;

  if (deletable.length === 0) {
    if (protectedTripCount > 0 && protectedCoverCount === 0) {
      showToast('旅の写真は Photo Log から削除できません（旅詳細から削除できます）', 'info');
    } else if (protectedCoverCount > 0 && protectedTripCount === 0) {
      showToast('車両カバー写真は車両編集から変更できます', 'info');
    } else {
      showToast('旅の写真・車両カバー写真は保護されているため削除できません', 'info');
    }
    return false;
  }

  const skipNote =
    protectedTripCount > 0
      ? `\n（※旅の写真 ${protectedTripCount} 枚${protectedCoverCount > 0 ? `・カバー写真 ${protectedCoverCount} 枚` : ''}は保護のためスキップされます）`
      : protectedCoverCount > 0
        ? `\n（※車両カバー写真 ${protectedCoverCount} 枚は保護のためスキップされます）`
        : '';

  const confirmText =
    deletable.length === 1
      ? `この写真を削除しますか？${skipNote}`
      : `写真 ${deletable.length} 枚を削除しますか？${skipNote}`;

  if (!confirm(confirmText)) return false;

  try {
    const { profile, starredIds, pinnedIds } = resolveShowcaseGalleryData(latest);

    // 削除対象の全ID・パス・正規化キーを収集
    const removeKeySet = new Set();
    const uploadedStorageToDelete = [];
    const maintRemovalsByLogId = new Map();

    for (const ph of deletable) {
      removeKeySet.add(ph.id);
      if (ph.path) removeKeySet.add(ph.path);
      if (ph.dedupKey) removeKeySet.add(ph.dedupKey);
      for (const a of ph.aliasIds || []) removeKeySet.add(a);

      if (ph.source === 'uploaded') {
        if (ph.path) uploadedStorageToDelete.push(ph.path);
      } else if (ph.source === 'maintenance' && ph.maintenanceLogId) {
        const arr = maintRemovalsByLogId.get(ph.maintenanceLogId) || [];
        arr.push(ph.path || ph.id);
        maintRemovalsByLogId.set(ph.maintenanceLogId, arr);
      }
    }

    // 1. uploaded_photos から除外
    const nextUploaded = (profile.uploaded_photos || []).filter((up) => {
      const uid = String(up.id || up.path || '').trim();
      const upPath = String(up.path || '').trim();
      return (
        !removeKeySet.has(uid) &&
        !removeKeySet.has(upPath) &&
        !removeKeySet.has(normalizePhotoDedupKey(upPath))
      );
    });

    // 2. 整備記録の写真が含まれている場合は該当 maintenance_log の photo_paths を更新
    for (const [logId, removedPaths] of maintRemovalsByLogId.entries()) {
      const mLog = state.maintenanceLogs.find((m) => m.id === logId);
      if (!mLog) continue;
      const curPaths = Array.isArray(mLog.photo_paths) ? mLog.photo_paths : [];
      const remSet = new Set(removedPaths.map((p) => normalizePhotoDedupKey(p)));
      const keptPaths = curPaths.filter(
        (p) => !removedPaths.includes(p) && !remSet.has(normalizePhotoDedupKey(p))
      );
      const actualRemoved = curPaths.filter((p) => !keptPaths.includes(p));
      if (actualRemoved.length === 0) continue;
      const updatedLog = await repo.updateMaintenanceLog(
        mLog.id,
        {
          bike_id: mLog.bike_id,
          recorded_at: String(mLog.recorded_at || '').slice(0, 10),
          category: mLog.category || 'other',
          odometer: Number(mLog.odometer) || 0,
          details: mLog.details || '',
          amount: Number(mLog.amount) || 0,
          oil_filter_changed: Boolean(mLog.oil_filter_changed),
          synced_trackers: mLog.synced_trackers || [],
        },
        [],
        keptPaths,
        actualRemoved
      );
      upsertById(state.maintenanceLogs, updatedLog);
    }

    // 3. ベストショット・固定リストからもクリーンアップ
    const isRemovedId = (id) =>
      removeKeySet.has(id) || removeKeySet.has(normalizePhotoDedupKey(id));
    const nextStarred = starredIds.filter((id) => !isRemovedId(id));
    const nextPinned = pinnedIds.filter((id) => !isRemovedId(id));
    const nextPositions = { ...(profile.photo_positions || {}) };
    for (const k of Object.keys(nextPositions)) {
      if (isRemovedId(k)) delete nextPositions[k];
    }
    const nextPhotoDates = { ...(profile.photo_dates || {}) };
    for (const k of Object.keys(nextPhotoDates)) {
      if (isRemovedId(k)) delete nextPhotoDates[k];
    }

    await applyBikeCarePatch(latest.id, {
      showcase_profile: {
        ...profile,
        uploaded_photos: nextUploaded,
        showcase_photo_ids: nextStarred,
        pinned_photo_ids: nextPinned,
        photo_positions: nextPositions,
        photo_dates: nextPhotoDates,
      },
    });

    if (uploadedStorageToDelete.length > 0) {
      await repo.deleteShowcaseStoragePaths(uploadedStorageToDelete);
    }

    if (exitSelectModeOnDone) {
      state.showcaseGallerySelectMode = false;
      state.showcaseGallerySelectedIds.clear();
    }

    render();
    return true;
  } catch (err) {
    showToast(`写真の削除に失敗しました: ${err.message}`, 'error');
    return false;
  }
}

async function uploadShowcaseGalleryPhotos(bike, files) {
  const latest = state.bikes.find((b) => b.id === bike.id) || bike;
  const selected = Array.from(files || []).filter(Boolean);
  if (selected.length === 0) return;
  const profile = normalizeShowcaseProfile(latest.showcase_profile || {});
  const galleryScopeKey = `bike_gallery:${latest.id}`;
  const existingGalleryPhotos = [
    ...(profile.uploaded_photos || []).map((item) => ({
      path: item?.path || '',
      url: item?.path ? getResolvedPhotoUrl(item.path) || (String(item.path).startsWith('data:') ? item.path : '') : '',
      sha256: item?.sha256 || '',
      dhash: item?.dhash || '',
    })),
    ...(latest.photo_url
      ? [{ path: latest.photo_url, url: getKeyCachedPhotoUrl(latest.photo_url) || getResolvedPhotoUrl(latest.photo_url) }]
      : []),
  ];

  const dedupe = await filterDuplicatePhotoFiles(selected, {
    scopeKey: galleryScopeKey,
    existingPhotos: existingGalleryPhotos,
  });
  if (dedupe.accepted.length === 0) {
    showToast(dedupe.notificationMessage || '同じ写真がすでに追加されています', 'warn');
    return;
  }
  if (dedupe.notificationMessage) {
    showToast(dedupe.notificationMessage, 'warn');
  }

  showToast(`写真 ${dedupe.accepted.length} 枚を圧縮・保存中...`, 'info');
  try {
    const compressed = [];
    const extractedDates = [];
    for (const item of dedupe.accepted) {
      // Canvas 圧縮前に元の File から EXIF 撮影日を抽出（フォールバック: lastModified → 当日）
      const takenDate = await extractPhotoDateFromFile(item.file);
      const c = await compressImageFile(item.file, {
        maxDimension: APP_CONFIG.IMAGE_MAX_DIMENSION,
        quality: APP_CONFIG.IMAGE_JPEG_QUALITY,
        generateThumbnail: true,
        thumbMaxDimension: APP_CONFIG.IMAGE_THUMB_MAX_DIMENSION,
        thumbQuality: APP_CONFIG.IMAGE_THUMB_JPEG_QUALITY,
      });
      compressed.push(c);
      extractedDates.push(takenDate);
    }
    const uploadedPaths = await repo.uploadShowcasePhotos(latest.id, compressed);
    if (!uploadedPaths.length) return;
    const nowDate = new Date();
    const todayStr = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, '0')}-${String(nowDate.getDate()).padStart(2, '0')}`;
    const ts = Date.now();
    const newEntries = uploadedPaths.map((p, idx) => {
      const meta = dedupe.accepted[idx] || {};
      return {
        id: repo.isSupabase() ? p : `sc-${ts}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        path: p,
        date: extractedDates[idx] || todayStr,
        caption: latest.name || 'ベストショット',
        ...(meta.sha256 ? { sha256: meta.sha256 } : {}),
        ...(meta.dhash ? { dhash: meta.dhash } : {}),
        ...(meta.fileSize ? { file_size: meta.fileSize } : {}),
      };
    });
    for (let idx = 0; idx < uploadedPaths.length; idx += 1) {
      const meta = dedupe.accepted[idx];
      if (meta) {
        await rememberPhotoFingerprint({
          scopeKey: galleryScopeKey,
          path: uploadedPaths[idx],
          sha256: meta.sha256,
          dhash: meta.dhash,
          fileSize: meta.fileSize,
        });
      }
    }
    const nextUploaded = [...newEntries, ...(profile.uploaded_photos || [])].slice(0, 300);

    // 署名付きURL（またはデモ DataURL）を即座にキャッシュ反映
    if (repo.isSupabase()) {
      const resolvedMap = await repo.resolvePhotoUrls(uploadedPaths);
      for (const [k, v] of resolvedMap.entries()) {
        state.photoUrlMap.set(k, v);
      }
    } else {
      uploadedPaths.forEach((p, i) => {
        if (compressed[i]?.dataUrl) state.photoUrlMap.set(p, compressed[i].dataUrl);
      });
    }

    await applyBikeCarePatch(latest.id, {
      showcase_profile: {
        ...profile,
        uploaded_photos: nextUploaded,
      },
    });
    state.showcaseGalleryFilter = 'all';
    showToast(`写真 ${uploadedPaths.length} 枚を追加しました`, 'success');
    render();
  } catch (err) {
    showToast(`写真の追加に失敗しました: ${err.message}`, 'error');
  }
}

async function applyMaintenanceTrackerSync(bike, odometer, trackerSync) {
  if (!trackerSync) return false;
  // 必ず最新の車両状態から読み直し、別項目を消さずに安全にマージする
  const latestBike = state.bikes.find((b) => b.id === bike?.id) || bike;
  if (!latestBike) return false;

  const {
    updateFrontTire,
    frontTireBrand,
    frontTireSize,
    updateRearTire,
    rearTireBrand,
    rearTireSize,
    updateCarTire,
    carTireBrand,
    carTireSize,
    resetTrackerIds = [],
  } = trackerSync;

  const patch = {};
  let changed = false;

  if (updateFrontTire || updateRearTire || updateCarTire) {
    const prev =
      latestBike.tires_info && typeof latestBike.tires_info === 'object'
        ? latestBike.tires_info
        : {};
    const nextTires = {
      front: { ...(prev.front || {}) },
      rear: { ...(prev.rear || {}) },
      all: { ...(prev.all || {}) },
      note: prev.note || '',
    };
    if (updateFrontTire) {
      nextTires.front.installed_odo = Number(odometer);
      if (frontTireBrand) nextTires.front.brand = frontTireBrand;
      if (frontTireSize) nextTires.front.size = frontTireSize;
    }
    if (updateRearTire) {
      nextTires.rear.installed_odo = Number(odometer);
      if (rearTireBrand) nextTires.rear.brand = rearTireBrand;
      if (rearTireSize) nextTires.rear.size = rearTireSize;
    }
    if (updateCarTire) {
      nextTires.all.installed_odo = Number(odometer);
      if (carTireBrand) nextTires.all.brand = carTireBrand;
      if (carTireSize) nextTires.all.size = carTireSize;
    }
    patch.tires_info = nextTires;
    changed = true;
  }

  let currentTrackers = latestBike.custom_trackers;
  if (typeof currentTrackers === 'string') {
    try {
      currentTrackers = JSON.parse(currentTrackers);
    } catch {
      currentTrackers = [];
    }
  }
  if (resetTrackerIds.length > 0 && Array.isArray(currentTrackers) && currentTrackers.length > 0) {
    const idSet = new Set(resetTrackerIds.map(String));
    patch.custom_trackers = currentTrackers.map((t) =>
      idSet.has(String(t.id)) ? { ...t, last_odo: Number(odometer) } : t
    );
    changed = true;
  }

  if (changed) {
    await applyBikeCarePatch(latestBike.id, patch);
  }
  return changed;
}

function openTiresEditor() {
  const ctx = getActiveBikeAndStats();
  if (!ctx) return;
  modals.openTiresModal({
    bike: ctx.bike,
    latestOdometer: ctx.stats.latestOdometer,
    onSave: async (tires_info) => {
      await applyBikeCarePatch(ctx.bike.id, { tires_info });
      showToast('タイヤ情報を保存しました', 'success');
      render();
    },
  });
}

function openOilSpecEditor() {
  const ctx = getActiveBikeAndStats();
  if (!ctx) return;
  modals.openOilSpecModal({
    bike: ctx.bike,
    onSave: async (specPatch) => {
      await applyBikeCarePatch(ctx.bike.id, specPatch);
      const hasAny = Boolean(
        specPatch.oil_viscosity || specPatch.oil_filter_code || specPatch.oil_capacity
      );
      showToast(hasAny ? 'オイル仕様メモを保存しました' : 'オイル仕様メモを非表示にしました', 'success');
      render();
    },
  });
}

function openWiperSpecEditor() {
  const ctx = getActiveBikeAndStats();
  if (!ctx) return;
  modals.openWiperSpecModal({
    bike: ctx.bike,
    onSave: async (wiper_size) => {
      await applyBikeCarePatch(ctx.bike.id, { wiper_size });
      showToast(wiper_size ? 'ワイパーサイズを保存しました' : 'ワイパーサイズを非表示にしました', 'success');
      render();
    },
  });
}

function openCustomTrackerEditor(tracker) {
  const ctx = getActiveBikeAndStats();
  if (!ctx) return;
  const bikeId = ctx.bike.id;

  modals.openCustomTrackerModal({
    bike: ctx.bike,
    tracker,
    latestOdometer: ctx.stats.latestOdometer,
    onSave: async (item) => {
      const latest = state.bikes.find((b) => b.id === bikeId) || ctx.bike;
      const list = Array.isArray(latest.custom_trackers) ? [...latest.custom_trackers] : [];
      let nextList;
      if (tracker) {
        nextList = list.map((t) => (String(t.id) === String(tracker.id) ? { ...item, id: tracker.id } : t));
      } else {
        nextList = [
          ...list,
          { ...item, id: `trk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` },
        ];
      }
      await applyBikeCarePatch(bikeId, { custom_trackers: nextList });
      showToast(tracker ? `「${item.name}」を更新しました` : `「${item.name}」を追加しました`, 'success');
      render();
    },
    onDelete: async (target) => {
      const latest = state.bikes.find((b) => b.id === bikeId) || ctx.bike;
      const list = Array.isArray(latest.custom_trackers) ? [...latest.custom_trackers] : [];
      const nextList = list.filter((t) => String(t.id) !== String(target.id));
      await applyBikeCarePatch(bikeId, { custom_trackers: nextList });
      showToast(`「${target.name}」を削除しました`);
      render();
    },
  });
}

async function addRecommendedTrackers(items = []) {
  const ctx = getActiveBikeAndStats();
  if (!ctx || !items.length) return;
  const current = Array.isArray(ctx.bike.custom_trackers) ? [...ctx.bike.custom_trackers] : [];
  const existingNames = new Set(current.map((t) => t.name));
  const toAdd = [];
  for (const item of items) {
    if (item.name && !existingNames.has(item.name)) {
      existingNames.add(item.name);
      toAdd.push(item);
    }
  }
  if (toAdd.length === 0) {
    showToast('すべてすでに登録済みです');
    return;
  }

  const nextList = [
    ...current,
    ...toAdd.map((item, idx) => ({
      id: `trk-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
      name: item.name,
      last_odo: ctx.stats.latestOdometer,
      interval_km: Number(item.interval_km) || 5000,
    })),
  ];

  try {
    await applyBikeCarePatch(ctx.bike.id, { custom_trackers: nextList });
    showToast(`おすすめ消耗品 ${toAdd.length} 件をトラッカーに追加しました`, 'success');
    render();
  } catch (err) {
    showToast(`追加エラー: ${err.message}`, 'error');
  }
}

function openDeadlineEditor(deadline) {
  const ctx = getActiveBikeAndStats();
  if (!ctx) return;
  const list = Array.isArray(ctx.bike.deadlines) ? [...ctx.bike.deadlines] : [];

  modals.openDeadlineModal({
    bike: ctx.bike,
    deadline,
    onSave: async (item) => {
      let nextList;
      if (deadline) {
        nextList = list.map((d) => (d.id === deadline.id ? { ...item, id: deadline.id } : d));
      } else {
        nextList = [
          ...list,
          { ...item, id: `dl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` },
        ];
      }
      await applyBikeCarePatch(ctx.bike.id, { deadlines: nextList });
      showToast(deadline ? `「${item.name}」を更新しました` : `期限「${item.name}」を登録しました`, 'success');
      render();
    },
    onDelete: async (target) => {
      const nextList = list.filter((d) => d.id !== target.id);
      await applyBikeCarePatch(ctx.bike.id, { deadlines: nextList });
      showToast(`期限「${target.name}」を削除しました`);
      render();
    },
  });
}

function openAddMaintenanceModal() {
  const ctx = getActiveBikeAndStats();
  if (!ctx) return;

  modals.openMaintenanceModal({
    bike: ctx.bike,
    latestOdometer: ctx.stats.latestOdometer,
    existingPhotoUrls: state.photoUrlMap,
    onSave: async (payload, photoState, trackerSync) => {
      const created = await repo.createMaintenanceLog(payload, photoState.newCompressedPhotos);
      upsertById(state.maintenanceLogs, created);
      const synced =
        (await applyMaintenanceTrackerSync(ctx.bike, payload.odometer, trackerSync)) ||
        Boolean(trackerSync?.updateEngineOil);
      await hydratePhotoUrls();
      persistCurrentStateToIndexedDb();
      const offlineSuffix = created?._offlineQueued ? '（オフライン保存済・復帰時に自動同期）' : '';
      showToast(
        (synced
          ? 'メンテナンス記録を保存し、連動トラッカーを更新しました'
          : 'メンテナンス記録を保存しました') + offlineSuffix,
        'success'
      );
      render();
    },
  });
}

function openEditMaintenanceModal(log) {
  const bike = state.bikes.find((b) => b.id === log.bike_id);
  if (!bike) return;
  const stats = calculateBikeStats(bike, state.fuelLogs, state.maintenanceLogs, state.tripLogs);

  modals.openMaintenanceModal({
    bike,
    log,
    latestOdometer: stats.latestOdometer,
    existingPhotoUrls: state.photoUrlMap,
    onSave: async (payload, photoState, trackerSync) => {
      const updated = await repo.updateMaintenanceLog(
        log.id,
        payload,
        photoState.newCompressedPhotos,
        photoState.keptPhotoPaths,
        photoState.removedPhotoPaths
      );
      upsertById(state.maintenanceLogs, updated);
      const synced =
        (await applyMaintenanceTrackerSync(bike, payload.odometer, trackerSync)) ||
        Boolean(trackerSync?.updateEngineOil);
      await hydratePhotoUrls();
      persistCurrentStateToIndexedDb();
      const offlineSuffix = updated?._offlineQueued ? '（オフライン保存済・復帰時に自動同期）' : '';
      showToast(
        (synced
          ? 'メンテナンス記録と連動トラッカーを更新しました'
          : 'メンテナンス記録を更新しました') + offlineSuffix,
        'success'
      );
      render();
    },
    onDelete: async (target) => {
      const res = await repo.deleteMaintenanceLog(target);
      state.maintenanceLogs = state.maintenanceLogs.filter((l) => l.id !== target.id);
      persistCurrentStateToIndexedDb();
      showToast(
        res?._offlineQueued
          ? 'メンテナンス記録を削除しました（オフライン保存済）'
          : 'メンテナンス記録を削除しました'
      );
      render();
    },
  });
}

// ============================================================================
// PWA Service Worker 登録 & アプリ起動
// ============================================================================
async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  try {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloaded) {
        reloaded = true;
        window.location.reload();
      }
    });
    const reg = await navigator.serviceWorker.register('./sw.js', {
      scope: './',
      updateViaCache: 'none',
    });
    reg.update().catch(() => {});
  } catch (err) {
    console.warn('[MotoLog] Service Worker registration skipped:', err);
  }
}

/**
 * 数値入力欄（input[type="number"]）でのトラックパッド2本指スクロール／ホイールや
 * 上下キーによる意図しない数値変更を全画面で防止する
 */
function installNumberInputGuards() {
  document.addEventListener(
    'wheel',
    (e) => {
      const active = document.activeElement;
      if (active && active.tagName === 'INPUT' && active.type === 'number') {
        active.blur();
      }
      const target = e.target;
      if (target && target.tagName === 'INPUT' && target.type === 'number' && target === document.activeElement) {
        target.blur();
      }
    },
    { capture: true, passive: true }
  );

  document.addEventListener('keydown', (e) => {
    if (
      (e.key === 'ArrowUp' || e.key === 'ArrowDown') &&
      e.target &&
      e.target.tagName === 'INPUT' &&
      e.target.type === 'number'
    ) {
      e.preventDefault();
    }
  });
}

async function bootstrap() {
  applyVehiclePillStyle(state.vehiclePillStyle);
  installNumberInputGuards();
  installSignedImageErrorRecovery();
  bindLongPressPhotoPreview(lightbox);
  registerServiceWorker();

  // Supabase メール認証リダイレクト時のエラーおよびパスワード再設定（type=recovery）を検知
  const hashParams = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
  const queryParams = new URLSearchParams(window.location.search);
  const authErrDesc =
    hashParams.get('error_description') ||
    queryParams.get('error_description') ||
    hashParams.get('error') ||
    queryParams.get('error');
  if (authErrDesc) {
    state.authUrlError = authErrDesc;
  }
  if (hashParams.get('type') === 'recovery' || queryParams.get('type') === 'recovery') {
    state.pendingPasswordRecovery = true;
    setTimeout(() => openPasswordRecoveryModalIfNeeded(), 350);
  }

  // スリープ復帰・ネットワーク復帰時の自動再同期（Stale-While-Revalidate＋未同期キュー送信）
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.screen === 'app' && repo.isOnline()) {
      refreshAllData({ silent: true, announceSynced: true, ensureRealtime: true });
    }
  });
  window.addEventListener('online', () => {
    if (state.screen === 'app') {
      if (state.mode === 'supabase') {
        state.realtimeStatus = 'connecting';
        updateSyncPillDom();
        refreshAllData({ silent: false, announceSynced: true, ensureRealtime: true });
      }
      showToast('オンラインに復帰しました（自動同期を開始）', 'success');
    }
  });
  window.addEventListener('offline', () => {
    if (state.mode === 'supabase') {
      state.realtimeStatus = 'offline';
      updateSyncPillDom();
    }
    showToast(
      state.pendingSyncCount > 0
        ? `オフラインです（未同期 ${state.pendingSyncCount} 件をローカル保存中）`
        : 'オフラインです（端末内キャッシュを表示中）',
      'warn'
    );
  });

  const params = new URLSearchParams(window.location.search);
  const forceDemoParam = params.get('demo') === '1';
  const wantDemo = forceDemoParam || sessionStorage.getItem(DEMO_MODE_SESSION_KEY) === '1';

  if (forceDemoParam) {
    await enterApp({ mode: 'demo', user: { id: 'demo-user', email: 'demo@local' } });
    return;
  }

  if (isSupabaseConfigured() && !wantDemo) {
    // 1. オフラインファースト即時起動：直前ログインユーザーがあれば通信を待たず IndexedDB から即表示
    const lastAuthUser = loadLastAuthUser();
    if (lastAuthUser?.id) {
      await enterApp({
        mode: 'supabase',
        user: lastAuthUser,
        verifySessionInBackground: true,
      });
      return;
    }

    // 2. 初回ログイン確認（オンライン時のみ Supabase Auth セッションを照会）
    if (repo.isOnline()) {
      try {
        await ensureSupabaseAuthListener();
        const session = await getCurrentSession();
        if (session?.user) {
          await enterApp({ mode: 'supabase', user: session.user });
          return;
        }
      } catch (err) {
        console.warn('[MotoLog] session check failed:', err);
      }
    }
  }

  if (wantDemo) {
    await enterApp({ mode: 'demo', user: { id: 'demo-user', email: 'demo@local' } });
    return;
  }

  state.screen = 'auth';
  render();
}

bootstrap();
