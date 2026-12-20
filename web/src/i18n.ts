/**
 * Tiny two-language UI dictionary (English + Hindi) for Kohra Radar.
 * Every visible string lives here; EN defines the key set and HI must match it.
 */

import type { ConfidenceLevel, VisibilityCategory } from "@kohra/core";
import { formatBandLabel, EN_UNITS, type BandLabelWords, type UnitWords } from "./lib/format.js";

export type Lang = "en" | "hi";

export const EN = {
  appName: "Kohra Radar",
  cityLine: "India · local visibility",
  tileHint: "The fog map follows the centre of your view. Use the location button to find your area.",
  languageButton: "हिंदी",
  switchLanguageAria: "Switch language to Hindi",

  sourceGroupLabel: "Data source",
  sourceLive: "Live",
  sourceSim: "Simulated",
  simBadge: "Simulated demo data",
  simBanner: "Simulated demo data: synthetic reports for demonstration only — not real people.",
  updatedJustNow: "Updated just now",
  updatedMinAgo: "Updated {n} min ago",
  refreshAria: "Refresh fog data",
  refreshFailed: "Couldn't refresh — showing the last loaded map.",
  offlineBanner: "You're offline — showing the last loaded map.",
  liveEmpty:
    "No live reports yet — the map shows the Open-Meteo forecast prior. Be the first to report visibility.",
  liveEmptyNoForecast:
    "No live reports or forecast yet — the map shows a cautious flat prior. Be the first to report visibility.",
  mapAria: "Interactive fog visibility map. Tap a cell for details.",
  devBasemapNotice:
    "Development basemap: public MapLibre demo tiles. Deployed builds use Amazon Location.",
  noBasemapNotice:
    "Basemap isn't configured (VITE_MAP_STYLE_URL). Fog colours are live and shown on a plain background.",
  basemapErrorNotice: "Some basemap tiles couldn't load. Fog colours are from Kohra Radar data.",
  retry: "Try again",

  legendTitle: "Visibility legend",
  cat_very_dense: "Very dense fog",
  cat_dense: "Dense fog",
  cat_moderate: "Moderate fog",
  cat_shallow: "Shallow fog",
  cat_mist: "Mist",
  cat_clear: "Clear",
  bandUnder: "Under {v}",
  bandOrMore: "{v} or more",
  bandOver: "Over {v}",
  conf_high: "High",
  conf_medium: "Medium",
  conf_low: "Low",
  legendConfidence: "Confidence:",
  legendConfidenceNote: "Faded and hatched cells are less certain.",

  reportButton: "Report visibility",

  loadingMap: "Loading fog map…",
  loadingAria: "Loading map data",
  errorTitle: "Couldn't load the fog map",
  errorConfigTitle: "Map API isn't configured",
  errorConfigBody: "Set VITE_API_URL to your API Gateway URL and rebuild the web app.",
  errorOfflineTitle: "You're offline",
  errorOfflineBody: "Connect to the internet to load the fog map.",
  errorNetworkBody: "Couldn't reach the fog service. Check your connection and try again.",
  errorBadResponseBody: "The fog service sent data the app couldn't read. Try again in a moment.",
  errorServerBody: "The fog service had a problem. Please try again.",
  errorEmptyTitle: "No fog data to show yet",
  errorEmptyBody: "The service returned an empty grid. Try again in a moment.",

  drawerTitle: "Visibility here",
  drawerApproxLocation: "Approx. {coords}",
  drawerClose: "Close details",
  drawerSummary: "About {median}, probably between {p10} and {p90}.",
  drawerConfidence: "{level} confidence · {pct}",
  drawerReports: "Crowd reports: {n}",
  drawerFreshest: "Freshest report {n} min ago",
  drawerNearest: "Nearest report {d} away",
  drawerNoReports: "No crowd reports here yet — this is the forecast prior only.",
  drawerNoReportsNoForecast:
    "No crowd reports and no forecast prior yet — this estimate is a cautious flat prior.",
  drawerForecast: "Open-Meteo forecast prior: {v}",
  drawerForecastFetched: "fetched {n} min ago",
  drawerForecastFetchedNow: "fetched just now",
  drawerForecastUnavailable: "Forecast prior unavailable",
  chartTitle: "Fusion: forecast prior → after reports",
  chartPrior: "Forecast prior",
  chartPosterior: "After crowd reports",
  chartNote:
    "Grey dashed line: forecast prior. Teal area: estimate after fusing the reports listed below.",
  chartAria: "Chart comparing the forecast prior with the estimate after crowd reports.",
  reportsListTitle: "Reports fused into this cell",
  reportsListEmpty: "None within 5 km in the last 3 hours.",
  reportModeLandmark: "Landmark",
  reportModeGeneric: "Rough band",
  reportMeta: "{mode} · {d} away · {n} min ago · weight {w}",
  reportTagSim: "Simulated",
  reportTagLive: "Live",

  reportTitle: "Report visibility",
  reportClose: "Close report",
  locateTitle: "Getting your location…",
  locateHint:
    "Your location is used only to find nearby landmarks and place your report on the map.",
  landmarksLoadingTitle: "Finding nearby landmarks…",
  landmarkFetchErrorTitle: "Couldn't load landmarks",
  landmarkFetchErrorBody:
    "The landmark list couldn't be reached. Check your connection and try again.",
  geoUnsupportedTitle: "Location isn't available on this device",
  geoUnsupportedBody:
    "This browser can't share your location, so we can't tell which landmarks are near you.",
  geoDeniedTitle: "Location access is blocked",
  geoDeniedBody: "Allow location for this site in your browser settings, then try again.",
  geoUnavailableTitle: "Couldn't find your location",
  geoUnavailableBody:
    "Your device couldn't get a location fix. Move to an open spot and try again.",
  geoTimeoutTitle: "Location timed out",
  geoTimeoutBody: "Getting your location took too long. Try again from an open spot.",
  geoOutsideTitle: "Outside the coverage area",
  geoOutsideBody: "Reports are available within the India coverage area.",
  reportOfflineTitle: "You're offline",
  reportOfflineBody: "Connect to the internet to report what you can see.",
  locationFound: "Location found · accurate to about {acc}",
  landmarkModeTitle: "Tap the farthest landmark you can clearly see",
  landmarkModeHint:
    "Pick a building, tower or temple you can actually make out — not just lights or glare.",
  genericModeTitle: "Roughly how far can you see?",
  genericModeHint:
    "There aren't enough landmarks nearby to compare, so choose the closest visibility range.",
  optionNoneTitle: "None visible",
  optionNoneSubtitle: "Can't make out any of these landmarks",
  optionAllTitle: "All visible",
  optionAllSubtitle: "Can see every landmark in this list",
  landmarkAway: "{d} away",
  chooseOptionHint: "Choose one option to continue.",
  confirmVisibility: "Recorded as visibility: {range}",
  confirmButton: "Confirm & submit",
  submitting: "Sending…",
  submitErrorNetwork: "Couldn't send your report. Check your connection and try again.",
  submitErrorOutside: "Your location is outside the India coverage area.",
  submitErrorLandmark: "A landmark was too far from your location. Please try again.",
  submitErrorGeneric: "The report couldn't be saved. Please try again.",
  simViewNote: "You're viewing simulated data. Your report will be added to the Live map.",
  submittedIntervalLabel: "Visibility recorded",
  thankYouTitle: "Thank you!",
  thankYouBody: "Your report is recorded on the live map.",
  thankYouHint: "It will help refine the map for the next 3 hours.",
  viewMap: "View map",
  cancel: "Cancel",

  tabFogMap: "Fog Map",
  tabConvoy: "Convoy",
  tabsAria: "Main sections",

  convoyTitle: "Convoy Guard",
  convoyNotConfiguredTitle: "Convoy WebSocket isn't configured",
  convoyNotConfiguredBody: "Set VITE_CONVOY_WS_URL to your deployed wss:// URL and rebuild.",
  convoySafetyTitle: "Safety notice",
  convoySafetyBody:
    "Prototype. Do not interact with your phone while driving. Use a mount or a passenger. This does not replace your attention or vehicle safety systems.",
  convoySafetyAccept: "I understand — start radar",
  convoyConnIdle: "Stopped",
  convoyConnConnecting: "Connecting…",
  convoyConnConnected: "Live",
  convoyConnReconnecting: "Reconnecting…",
  convoyConnOffline: "Offline",
  convoyGpsLabel: "GPS ±{acc}",
  convoyGpsWaiting: "GPS waiting…",
  convoyGpsDenied: "GPS blocked",
  convoyGpsOutside: "Outside India coverage area",
  convoyFogLabel: "Vis p10 ~{vis}",
  convoyFogUnknown: "Fog unknown",
  convoyVoiceOn: "Voice on",
  convoyVoiceOff: "Voice off",
  convoyDemoStart: "Join simulated highway",
  convoyDemoStop: "Stop demo drive",
  convoyDemoBadge: "SIMULATED HIGHWAY",
  convoyRadarAria: "Heading-up convoy radar showing nearby participating vehicles and hazards.",
  convoyNoAlert: "Clear ahead — no active convoy alerts",
  convoyAlertRiskTitle: "{level} risk ahead",
  convoyAlertBrakeTitle: "Hard braking ahead!",
  convoyAlertBrakeBody: "Vehicle {d} m ahead braked hard ({decel} m/s²). Slow down.",
  convoyAlertHazardTitle: "{type} ahead!",
  convoyAlertHazardBody: "{type} {d} m ahead (ETA {eta} s).",
  convoyRisk_none: "Clear",
  convoyRisk_caution: "Caution",
  convoyRisk_warning: "Warning",
  convoyRisk_critical: "Critical",
  convoyHazardSection: "Report hazard ahead (one tap)",
  convoyHazard_stopped_vehicle: "Stopped vehicle",
  convoyHazard_accident: "Accident",
  convoyHazard_obstruction: "Obstruction",
  convoyHazardPending: "Sending {type} in {s}s…",
  convoyHazardSent: "{type} reported ahead.",
  convoyUndo: "Undo",
  convoyDebugToggle: "Debug",
  convoyDebugLatency: "Latency: {ms} ms",
  convoyDebugNeighbours: "Neighbours: {n}",
  convoyDebugVehicleId: "Session ID: {id}",
  convoyDebugPaused: "Paused (tab hidden)",
  convoyDebugLastMsg: "Last message",
  convoySpeedLabel: "{kmh} km/h",
  convoyLimitations:
    "Prototype limitations: only detects phones running this app. GPS (~3–10 m, 1 Hz) cannot tell lanes, flyovers, or parallel carriageways. Oncoming and cross traffic are shown but not alerted. GPS speed is noisy and network lag adds delay. Fog visibility is a crowd+forecast estimate. Evaluated on simulated data only.",
  convoyPausedBanner: "Radar paused while tab is hidden to save battery.",
  convoyWhyToggle: "Fog & risk details",
  convoyWhyTitle: "Why this risk level?",
  convoyWhyEmpty: "No forward same-lane collision risk detected right now.",
  convoyFogSummary:
    "Fog estimate: median ~{median}, conservative p10 ~{p10} ({conf} confidence, {n} reports).",
  convoyFogNoData:
    "Fog visibility unavailable here — no fog adjustment is applied to TTC thresholds.",
  convoyFogFactorNote: "Fog margin widening active (+{pct}% on TTC thresholds).",
} as const;

export type MessageKey = keyof typeof EN;

export const HI: Record<MessageKey, string> = {
  appName: "Kohra Radar",
  cityLine: "भारत · स्थानीय दृश्यता",
  tileHint: "मैप का केंद्र बदलने पर स्थानीय कोहरा डेटा बदलता है। अपनी जगह के लिए लोकेशन बटन दबाएँ।",
  languageButton: "English",
  switchLanguageAria: "भाषा बदलकर अंग्रेज़ी करें",

  sourceGroupLabel: "डेटा स्रोत",
  sourceLive: "लाइव",
  sourceSim: "सिम्युलेटेड",
  simBadge: "सिम्युलेटेड डेमो डेटा",
  simBanner: "सिम्युलेटेड डेमो डेटा: केवल प्रदर्शन के लिए कृत्रिम रिपोर्ट — असली लोगों की नहीं।",
  updatedJustNow: "अभी अपडेट हुआ",
  updatedMinAgo: "{n} मिनट पहले अपडेट हुआ",
  refreshAria: "कोहरे का डेटा रीफ़्रेश करें",
  refreshFailed: "रीफ़्रेश नहीं हो सका — पिछला लोड किया गया मैप दिख रहा है।",
  offlineBanner: "आप ऑफ़लाइन हैं — पिछला लोड किया गया मैप दिख रहा है।",
  liveEmpty:
    "अभी कोई लाइव रिपोर्ट नहीं — मैप Open-Meteo के मौसम पूर्वानुमान पर आधारित है। विज़िबिलिटी की पहली रिपोर्ट आप दें।",
  liveEmptyNoForecast:
    "अभी न कोई लाइव रिपोर्ट है न मौसम पूर्वानुमान — मैप एक सतर्क सामान्य पूर्व-धारणा दिखा रहा है। विज़िबिलिटी की पहली रिपोर्ट आप दें।",
  mapAria: "इंटरैक्टिव विज़िबिलिटी मैप। विवरण के लिए सेल पर टैप करें।",
  devBasemapNotice:
    "डेवलपमेंट बेसमैप: सार्वजनिक MapLibre डेमो टाइल्स। तैनात बिल्ड Amazon Location का उपयोग करते हैं।",
  noBasemapNotice:
    "बेसमैप कॉन्फ़िगर नहीं है (VITE_MAP_STYLE_URL)। कोहरे के रंग लाइव हैं और सादे बैकग्राउंड पर दिखाए जा रहे हैं।",
  basemapErrorNotice: "कुछ बेसमैप टाइल्स लोड नहीं हो सकीं। कोहरे के रंग कोहरा रडार के डेटा से हैं।",
  retry: "फिर कोशिश करें",

  legendTitle: "विज़िबिलिटी लेजेंड",
  cat_very_dense: "बहुत घना कोहरा",
  cat_dense: "घना कोहरा",
  cat_moderate: "मध्यम कोहरा",
  cat_shallow: "हल्का कोहरा",
  cat_mist: "धुंध",
  cat_clear: "साफ़",
  bandUnder: "{v} से कम",
  bandOrMore: "{v} या अधिक",
  bandOver: "{v} से अधिक",
  conf_high: "उच्च",
  conf_medium: "मध्यम",
  conf_low: "कम",
  legendConfidence: "विश्वास स्तर:",
  legendConfidenceNote: "फीके और धारीदार सेल कम निश्चित हैं।",

  reportButton: "विज़िबिलिटी रिपोर्ट करें",

  loadingMap: "कोहरा मैप लोड हो रहा है…",
  loadingAria: "मैप डेटा लोड हो रहा है",
  errorTitle: "कोहरा मैप लोड नहीं हो सका",
  errorConfigTitle: "मैप API कॉन्फ़िगर नहीं है",
  errorConfigBody: "VITE_API_URL में अपना API Gateway URL सेट करें और वेब ऐप दोबारा बिल्ड करें।",
  errorOfflineTitle: "आप ऑफ़लाइन हैं",
  errorOfflineBody: "कोहरा मैप लोड करने के लिए इंटरनेट से जुड़ें।",
  errorNetworkBody: "कोहरा सेवा तक नहीं पहुँच सके। कनेक्शन जांचें और फिर कोशिश करें।",
  errorBadResponseBody: "कोहरा सेवा ने ऐसा डेटा भेजा जिसे ऐप पढ़ नहीं सका। थोड़ी देर बाद कोशिश करें।",
  errorServerBody: "कोहरा सेवा में कोई समस्या हुई। कृपया फिर कोशिश करें।",
  errorEmptyTitle: "दिखाने के लिए अभी कोहरा डेटा नहीं है",
  errorEmptyBody: "सेवा ने खाली ग्रिड लौटाया। थोड़ी देर बाद कोशिश करें।",

  drawerTitle: "यहाँ की विज़िबिलिटी",
  drawerApproxLocation: "लगभग {coords}",
  drawerClose: "विवरण बंद करें",
  drawerSummary: "लगभग {median}, संभवतः {p10} से {p90} के बीच।",
  drawerConfidence: "{level} विश्वास · {pct}",
  drawerReports: "लोगों की रिपोर्ट: {n}",
  drawerFreshest: "सबसे नई रिपोर्ट {n} मिनट पहले",
  drawerNearest: "सबसे नज़दीकी रिपोर्ट {d} दूर",
  drawerNoReports: "यहाँ अभी कोई रिपोर्ट नहीं — यह केवल मौसम पूर्वानुमान है।",
  drawerNoReportsNoForecast:
    "अभी न कोई रिपोर्ट है न मौसम पूर्वानुमान — यह अनुमान एक सतर्क सामान्य पूर्व-धारणा है।",
  drawerForecast: "Open-Meteo पूर्वानुमान: {v}",
  drawerForecastFetched: "{n} मिनट पहले प्राप्त",
  drawerForecastFetchedNow: "अभी प्राप्त",
  drawerForecastUnavailable: "मौसम पूर्वानुमान उपलब्ध नहीं है",
  chartTitle: "फ्यूज़न: पूर्वानुमान → रिपोर्ट के बाद",
  chartPrior: "मौसम पूर्वानुमान",
  chartPosterior: "रिपोर्ट के बाद",
  chartNote: "ग्रे डैश लाइन: मौसम पूर्वानुमान। टील क्षेत्र: नीचे दी गई रिपोर्ट जोड़ने के बाद का अनुमान।",
  chartAria: "मौसम पूर्वानुमान और रिपोर्ट के बाद के अनुमान की तुलना करने वाला चार्ट।",
  reportsListTitle: "इस सेल में शामिल रिपोर्ट",
  reportsListEmpty: "पिछले 3 घंटों में 5 किमी के भीतर कोई नहीं।",
  reportModeLandmark: "लैंडमार्क",
  reportModeGeneric: "अनुमानित श्रेणी",
  reportMeta: "{mode} · {d} दूर · {n} मिनट पहले · भार {w}",
  reportTagSim: "सिम्युलेटेड",
  reportTagLive: "लाइव",

  reportTitle: "विज़िबिलिटी रिपोर्ट करें",
  reportClose: "रिपोर्ट बंद करें",
  locateTitle: "आपकी लोकेशन ली जा रही है…",
  locateHint: "आपकी लोकेशन का उपयोग केवल आस-पास के लैंडमार्क खोजने और रिपोर्ट को मैप पर रखने में होता है।",
  landmarksLoadingTitle: "आस-पास के लैंडमार्क खोजे जा रहे हैं…",
  landmarkFetchErrorTitle: "लैंडमार्क लोड नहीं हो सके",
  landmarkFetchErrorBody: "लैंडमार्क सूची तक नहीं पहुँच सके। कनेक्शन जांचें और फिर कोशिश करें।",
  geoUnsupportedTitle: "इस डिवाइस पर लोकेशन उपलब्ध नहीं है",
  geoUnsupportedBody:
    "यह ब्राउज़र आपकी लोकेशन साझा नहीं कर सकता, इसलिए हम नहीं बता सकते कि आपके पास कौन से लैंडमार्क हैं।",
  geoDeniedTitle: "लोकेशन की अनुमति बंद है",
  geoDeniedBody: "ब्राउज़र सेटिंग में इस साइट को लोकेशन की अनुमति दें, फिर कोशिश करें।",
  geoUnavailableTitle: "आपकी लोकेशन नहीं मिल सकी",
  geoUnavailableBody: "डिवाइस आपकी लोकेशन का पता नहीं लगा सका। खुले स्थान पर जाकर फिर कोशिश करें।",
  geoTimeoutTitle: "लोकेशन में बहुत समय लगा",
  geoTimeoutBody: "लोकेशन लेने में बहुत समय लग गया। खुले स्थान से फिर कोशिश करें।",
  geoOutsideTitle: "आप सेवा क्षेत्र के बाहर हैं",
  geoOutsideBody: "रिपोर्ट भारत के कवरेज क्षेत्र में उपलब्ध हैं।",
  reportOfflineTitle: "आप ऑफ़लाइन हैं",
  reportOfflineBody: "आपको क्या दिख रहा है बताने के लिए इंटरनेट से जुड़ें।",
  locationFound: "लोकेशन मिल गई · लगभग {acc} तक सटीक",
  landmarkModeTitle: "आप जो सबसे दूर का लैंडमार्क साफ़ देख सकते हैं, उसे चुनें",
  landmarkModeHint: "ऐसी इमारत, टावर या मंदिर चुनें जिसे आप वाकई पहचान सकते हैं — सिर्फ़ रोशनी या चमक नहीं।",
  genericModeTitle: "आप लगभग कितनी दूर तक देख सकते हैं?",
  genericModeHint: "तुलना के लिए पास पर्याप्त लैंडमार्क नहीं हैं, इसलिए विज़िबिलिटी की नज़दीकी श्रेणी चुनें।",
  optionNoneTitle: "कोई नहीं दिख रहा",
  optionNoneSubtitle: "इनमें से कोई भी लैंडमार्क नहीं दिख रहा",
  optionAllTitle: "सभी दिख रहे हैं",
  optionAllSubtitle: "इस सूची के सभी लैंडमार्क दिख रहे हैं",
  landmarkAway: "{d} दूर",
  chooseOptionHint: "आगे बढ़ने के लिए एक विकल्प चुनें।",
  confirmVisibility: "विज़िबिलिटी दर्ज होगी: {range}",
  confirmButton: "पुष्टि करें और भेजें",
  submitting: "भेजा जा रहा है…",
  submitErrorNetwork: "रिपोर्ट नहीं भेजी जा सकी। कनेक्शन जांचें और फिर कोशिश करें।",
  submitErrorOutside: "आपकी लोकेशन भारत के कवरेज क्षेत्र के बाहर है।",
  submitErrorLandmark: "एक लैंडमार्क आपकी लोकेशन से बहुत दूर था। कृपया फिर कोशिश करें।",
  submitErrorGeneric: "रिपोर्ट सेव नहीं हो सकी। कृपया फिर कोशिश करें।",
  simViewNote: "आप सिम्युलेटेड डेटा देख रहे हैं। आपकी रिपोर्ट लाइव मैप में जुड़ेगी।",
  submittedIntervalLabel: "दर्ज विज़िबिलिटी",
  thankYouTitle: "धन्यवाद!",
  thankYouBody: "आपकी रिपोर्ट लाइव मैप पर दर्ज हो गई है।",
  thankYouHint: "यह अगले 3 घंटे तक मैप को बेहतर बनाने में मदद करेगी।",
  viewMap: "मैप देखें",
  cancel: "रद्द करें",

  tabFogMap: "कोहरा मैप",
  tabConvoy: "कॉनवॉय",
  tabsAria: "मुख्य अनुभाग",

  convoyTitle: "कॉनवॉय गार्ड",
  convoyNotConfiguredTitle: "कॉनवॉय WebSocket कॉन्फ़िगर नहीं है",
  convoyNotConfiguredBody: "VITE_CONVOY_WS_URL में अपना wss:// URL सेट करें और दोबारा बिल्ड करें।",
  convoySafetyTitle: "सुरक्षा सूचना",
  convoySafetyBody:
    "प्रोटोटाइप। गाड़ी चलाते समय फ़ोन न छुएँ। माउंट या सहयात्री का उपयोग करें। यह आपके ध्यान या वाहन सुरक्षा प्रणाली का विकल्प नहीं है।",
  convoySafetyAccept: "मैं समझता हूँ — रडार शुरू करें",
  convoyConnIdle: "बंद",
  convoyConnConnecting: "जुड़ रहा है…",
  convoyConnConnected: "लाइव",
  convoyConnReconnecting: "फिर जुड़ रहा है…",
  convoyConnOffline: "ऑफ़लाइन",
  convoyGpsLabel: "GPS ±{acc}",
  convoyGpsWaiting: "GPS की प्रतीक्षा…",
  convoyGpsDenied: "GPS अनुमति बंद",
  convoyGpsOutside: "भारत के कवरेज क्षेत्र के बाहर",
  convoyFogLabel: "दृश्यता p10 ~{vis}",
  convoyFogUnknown: "कोहरा अज्ञात",
  convoyVoiceOn: "आवाज़ चालू",
  convoyVoiceOff: "आवाज़ बंद",
  convoyDemoStart: "सिम्युलेटेड हाईवे से जुड़ें",
  convoyDemoStop: "डेमो रोकें",
  convoyDemoBadge: "सिम्युलेटेड हाईवे",
  convoyRadarAria: "हेडिंग-अप कॉनवॉय रडार जो पास के वाहनों और ख़तरों को दिखाता है।",
  convoyNoAlert: "आगे साफ़ — कोई सक्रिय कॉनवॉय चेतावनी नहीं",
  convoyAlertRiskTitle: "आगे {level} जोखिम",
  convoyAlertBrakeTitle: "आगे तेज़ ब्रेक!",
  convoyAlertBrakeBody: "{d} मी आगे वाहन ने तेज़ ब्रेक लगाए ({decel} m/s²)। धीमे चलें।",
  convoyAlertHazardTitle: "आगे {type}!",
  convoyAlertHazardBody: "{d} मी आगे {type} (ETA {eta} से)।",
  convoyRisk_none: "सामान्य",
  convoyRisk_caution: "सतर्क",
  convoyRisk_warning: "चेतावनी",
  convoyRisk_critical: "गंभीर",
  convoyHazardSection: "आगे ख़तरा रिपोर्ट करें (एक टैप)",
  convoyHazard_stopped_vehicle: "रुका हुआ वाहन",
  convoyHazard_accident: "दुर्घटना",
  convoyHazard_obstruction: "रुकावट",
  convoyHazardPending: "{s} से में {type} भेज रहे हैं…",
  convoyHazardSent: "{type} रिपोर्ट भेजा गया।",
  convoyUndo: "रद्द करें",
  convoyDebugToggle: "डीबग",
  convoyDebugLatency: "लेटेंसी: {ms} ms",
  convoyDebugNeighbours: "आस-पास वाहन: {n}",
  convoyDebugVehicleId: "सत्र ID: {id}",
  convoyDebugPaused: "रोका गया (टैब छिपा है)",
  convoyDebugLastMsg: "आख़िरी संदेश",
  convoySpeedLabel: "{kmh} km/h",
  convoyLimitations:
    "प्रोटोटाइप सीमाएँ: केवल इस ऐप वाले फ़ोन दिखते हैं। GPS (~3–10 मी, 1 Hz) लेन, फ्लाईओवर या समानांतर सड़क नहीं पहचान सकता। सामने से आने वाले और क्रॉस ट्रैफ़िक पर अलर्ट नहीं है। GPS गति में शोर और नेटवर्क देरी संभव है। कोहरा अनुमान केवल भीड़+पूर्वानुमान है। केवल सिम्युलेटेड डेटा पर जाँचा गया।",
  convoyPausedBanner: "बैटरी बचाने के लिए टैब छिपा होने पर रडार रुका है।",
  convoyWhyToggle: "कोहरा और जोखिम विवरण",
  convoyWhyTitle: "यह जोखिम स्तर क्यों?",
  convoyWhyEmpty: "अभी आगे समान लेन में कोई टकराव जोखिम नहीं दिख रहा।",
  convoyFogSummary: "कोहरा अनुमान: मध्य ~{median}, सतर्क p10 ~{p10} ({conf} विश्वास, {n} रिपोर्ट)।",
  convoyFogNoData: "यहाँ कोहरा डेटा उपलब्ध नहीं — TTC सीमाओं में कोहरा समायोजन नहीं किया गया।",
  convoyFogFactorNote: "कोहरा सुरक्षा मार्जिन सक्रिय (TTC सीमाओं में +{pct}%)।",
};

export const MESSAGES: Record<Lang, Record<MessageKey, string>> = { en: EN, hi: HI };

export const UNITS: Record<Lang, UnitWords> = {
  en: EN_UNITS,
  hi: { m: "मी", km: "किमी" },
};

/** Replace {name} placeholders; unknown placeholders stay visible for easier debugging. */
export function translate(
  lang: Lang,
  key: MessageKey,
  vars?: Record<string, string | number>,
): string {
  const template = MESSAGES[lang][key];
  if (vars === undefined) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = vars[name];
    return value === undefined ? match : String(value);
  });
}

/** Stored preference wins; otherwise Hindi when the browser prefers Hindi, else English. */
export function detectLang(stored: string | null, navigatorLanguage?: string): Lang {
  if (stored === "en" || stored === "hi") return stored;
  return navigatorLanguage?.toLowerCase().startsWith("hi") ? "hi" : "en";
}

export function bandWords(lang: Lang): BandLabelWords {
  return {
    underValue: (value) => translate(lang, "bandUnder", { v: value }),
    orMoreValue: (value) => translate(lang, "bandOrMore", { v: value }),
  };
}

/** Format a visibility interval with localized words and units. */
export function translateBand(lang: Lang, minM: number, maxM: number | null): string {
  return formatBandLabel(minM, maxM, bandWords(lang), UNITS[lang]);
}

const CATEGORY_KEY: Record<VisibilityCategory, MessageKey> = {
  very_dense: "cat_very_dense",
  dense: "cat_dense",
  moderate: "cat_moderate",
  shallow: "cat_shallow",
  mist: "cat_mist",
  clear: "cat_clear",
};

export function categoryLabel(lang: Lang, category: VisibilityCategory): string {
  return translate(lang, CATEGORY_KEY[category]);
}

const CONFIDENCE_KEY: Record<ConfidenceLevel, MessageKey> = {
  high: "conf_high",
  medium: "conf_medium",
  low: "conf_low",
};

export function confidenceLabel(lang: Lang, level: ConfidenceLevel): string {
  return translate(lang, CONFIDENCE_KEY[level]);
}
