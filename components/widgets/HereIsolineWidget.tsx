// components/widgets/HereIsolineWidget.tsx
'use client';

import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Clock, Car, Bike, PersonStanding, Loader2, MapPin, AlertCircle } from 'lucide-react';
import { geocode } from '@/lib/mapquest';
import { decodeHereFlexiblePolyline } from '@/lib/hereFlexiblePolyline';
import MapQuestMap from './MapQuestMap';
import MapQuestPoweredLogo from './MapQuestPoweredLogo';
import AddressAutocomplete from '../AddressAutocomplete';
import WidgetHeader from './WidgetHeader';
import { resolveMapCenter, type DemoMapProps } from '@/lib/demo/mapDefaults';
import { prismWidgetThemeProps } from '@/lib/widgetShellTheme';

type TransportMode = 'car' | 'pedestrian' | 'bicycle';

interface IsolinePolygon {
  timeMinutes: number;
  color: string;
  coordinates: { lat: number; lng: number }[];
}

interface HereIsolineWidgetProps extends DemoMapProps {
  address?: string;
  lat?: number;
  lng?: number;
  defaultTimeMinutes?: number;
  accentColor?: string;
  darkMode?: boolean;
  showBranding?: boolean;
  companyName?: string;
  companyLogo?: string;
  fontFamily?: string;
  borderRadius?: string;
  onIsolineCalculated?: (polygon: IsolinePolygon) => void;
}

const mapQuestApiKey = process.env.NEXT_PUBLIC_MAPQUEST_API_KEY || '';

const ISOLINE_COLORS: Record<number, string> = {
  5: '#22c55e',
  10: '#84cc16',
  15: '#eab308',
  20: '#f97316',
  30: '#ef4444',
  45: '#dc2626',
  60: '#b91c1c',
};

const TIME_PRESETS = [5, 10, 15, 20, 30, 45, 60];

export default function HereIsolineWidget({
  address: initialAddress = '',
  lat: initialLat,
  lng: initialLng,
  defaultTimeMinutes = 15,
  accentColor = '#3B82F6',
  darkMode = false,
  mapType,
  showBranding = true,
  companyName,
  companyLogo,
  fontFamily,
  onIsolineCalculated,
  defaultMapCenter,
  defaultMapZoom,
}: HereIsolineWidgetProps) {
  const [address, setAddress] = useState(initialAddress);
  const [location, setLocation] = useState<{ lat: number; lng: number } | null>(
    initialLat && initialLng ? { lat: initialLat, lng: initialLng } : null
  );
  const [transportMode, setTransportMode] = useState<TransportMode>('car');
  const [timeMinutes, setTimeMinutes] = useState(defaultTimeMinutes);
  const [customTime, setCustomTime] = useState('');
  const [isoline, setIsoline] = useState<IsolinePolygon | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Keep Tailwind classes for AddressAutocomplete compatibility
  const inputBg = darkMode ? 'bg-gray-700' : 'bg-gray-50';
  const textColor = darkMode ? 'text-white' : 'text-gray-900';
  const mutedText = darkMode ? 'text-gray-200' : 'text-gray-500';
  const borderColor = darkMode ? 'border-gray-700' : 'border-gray-200';

  const transportModes: { id: TransportMode; icon: any; label: string }[] = [
    { id: 'car', icon: Car, label: 'Drive' },
    { id: 'bicycle', icon: Bike, label: 'Bike' },
    { id: 'pedestrian', icon: PersonStanding, label: 'Walk' },
  ];

  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, []);

  const getIsolineColor = (minutes: number): string => {
    const presets = Object.keys(ISOLINE_COLORS).map(Number).sort((a, b) => a - b);
    for (const preset of presets) {
      if (minutes <= preset) {
        return ISOLINE_COLORS[preset];
      }
    }
    return ISOLINE_COLORS[60];
  };

  const calculateIsoline = useCallback(async () => {
    if (!address && !location) {
      setError('Please enter an address');
      return;
    }

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    abortControllerRef.current = new AbortController();

    setLoading(true);
    setError(null);

    try {
      let center = location;

      if (!center && address) {
        const geocoded = await geocode(address);
        if (!geocoded || !geocoded.lat || !geocoded.lng) {
          throw new Error('Could not find that address. Please try a different location.');
        }
        center = { lat: geocoded.lat, lng: geocoded.lng };
        setLocation(center);
      }

      if (!center) {
        throw new Error('No location available');
      }

      if (center.lat < -90 || center.lat > 90 || center.lng < -180 || center.lng > 180) {
        throw new Error('Invalid coordinates');
      }

      const rangeSeconds = timeMinutes * 60;

      if (rangeSeconds > 7200) {
        throw new Error('Maximum travel time is 2 hours');
      }

      const params = new URLSearchParams({
        endpoint: 'isoline',
        origin: `${center.lat},${center.lng}`,
        rangeType: 'time',
        rangeValues: String(rangeSeconds),
        transportMode: transportMode,
      });

      const response = await fetch(`/api/here?${params}`, {
        signal: abortControllerRef.current.signal,
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));

        if (response.status === 429) {
          throw new Error('Too many requests. Please wait a moment and try again.');
        }

        if (response.status === 500 && errorData.error?.includes('not configured')) {
          throw new Error('Travel-time area service is not configured. Please add the required server API key.');
        }

        throw new Error(errorData.error || 'Failed to calculate reachable area');
      }

      const data = await response.json();

      if (!data.isolines || data.isolines.length === 0) {
        throw new Error('No reachable area found. The location may be inaccessible.');
      }

      const isolineData = data.isolines[0];
      if (!isolineData.polygons || isolineData.polygons.length === 0) {
        throw new Error('Could not calculate reachable area for this location.');
      }

      const polygonData = isolineData.polygons[0];
      let coordinates: { lat: number; lng: number }[] = [];

      if (polygonData.outer) {
        const decoded = decodeHereFlexiblePolyline(polygonData.outer);
        coordinates = decoded.points.map(p => ({ lat: p.lat, lng: p.lng }));
      }

      if (coordinates.length === 0) {
        throw new Error('Invalid polygon data received');
      }

      const polygon: IsolinePolygon = {
        timeMinutes,
        color: getIsolineColor(timeMinutes),
        coordinates,
      };

      setIsoline(polygon);
      onIsolineCalculated?.(polygon);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
      setError(err instanceof Error ? err.message : 'Failed to calculate reachable area');
      setIsoline(null);
    } finally {
      setLoading(false);
    }
  }, [address, location, timeMinutes, transportMode, onIsolineCalculated]);

  const autoCalcKeyRef = useRef('');
  useEffect(() => {
    if (!location) return;
    const key = `${location.lat}|${location.lng}|${timeMinutes}|${transportMode}`;
    if (autoCalcKeyRef.current === key) return;
    autoCalcKeyRef.current = key;
    void calculateIsoline();
  }, [location, timeMinutes, transportMode, calculateIsoline]);

  const handleTimeChange = (value: string) => {
    const num = parseInt(value, 10);
    if (!isNaN(num) && num > 0 && num <= 120) {
      setTimeMinutes(num);
      setCustomTime(value);
    }
  };

  const handlePresetClick = (preset: number) => {
    setTimeMinutes(preset);
    setCustomTime('');
  };

  const mapCenter = resolveMapCenter(location, defaultMapCenter);
  const mapMarkers = location
    ? [{ lat: location.lat, lng: location.lng, label: 'Start', color: accentColor }]
    : [];

  const mapPolygons = useMemo(() => {
    if (!location || !isoline) return [];
    return [
      {
        coordinates: isoline.coordinates,
        color: isoline.color,
        fillOpacity: 0.32,
        strokeWidth: 2.5,
      },
    ];
  }, [location, isoline]);

  return (
    <div 
      className="prism-widget w-full md:w-[1089px]"
      {...prismWidgetThemeProps(darkMode)}
      style={{ 
        fontFamily: fontFamily || 'var(--brand-font)',
        '--brand-primary': accentColor,
      } as React.CSSProperties}
    >
      <WidgetHeader
        title="Reachable Area"
        subtitle="See how far you can travel from a starting place in the time you choose."
        variant="impressive"
        layout="inline"
        icon={<Clock className="w-4 h-4" />}
      />
      <div className="flex flex-col md:flex-row md:h-[678px]">
        {/* Map - shown first on mobile */}
        <div className="h-[363px] md:h-auto md:flex-1 md:order-2">
          <MapQuestMap
            apiKey={mapQuestApiKey}
            center={mapCenter}
            zoom={location ? 11 : (defaultMapZoom ?? 13)}
            darkMode={darkMode}
            mapType={mapType}
            accentColor={accentColor}
            height="100%"
            markers={mapMarkers}
            polygons={mapPolygons}
          />
        </div>
        {/* Controls Panel */}
        <div 
          className="w-full md:w-80 flex-shrink-0 flex flex-col overflow-hidden border-t md:border-t-0 md:border-r md:order-1"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex-1 overflow-y-auto prism-scrollbar p-4">
            {/* Address Input */}
            <div className="mb-3">
              <label 
                className="block text-xs font-medium mb-1.5"
                style={{ color: 'var(--text-muted)' }}
              >
                Starting Location
              </label>
              <div
                className="rounded-xl flex items-center gap-2.5"
                style={{ background: 'var(--bg-input)', border: '1px solid var(--border-subtle)', padding: '10px 12px' }}
              >
                <MapPin className="w-4 h-4 flex-shrink-0" style={{ color: accentColor }} />
                <AddressAutocomplete
                  value={address}
                  onChange={(v) => {
                    setAddress(v);
                    setLocation(null);
                    setIsoline(null);
                    setError(null);
                  }}
                  onSelect={(result) => {
                    if (result.lat && result.lng) {
                      setLocation({ lat: result.lat, lng: result.lng });
                    }
                  }}
                  placeholder="Enter an address..."
                  darkMode={darkMode}
                  inputBg={inputBg}
                  textColor={textColor}
                  mutedText={mutedText}
                  borderColor={borderColor}
                  className="flex-1"
                  hideIcon
                />
              </div>
            </div>

            {/* Transport Mode */}
            <div className="mb-3">
              <label 
                className="block text-xs font-medium mb-1.5"
                style={{ color: 'var(--text-muted)' }}
              >
                Travel Mode
              </label>
              <div className="flex gap-1.5">
                {transportModes.map((mode) => {
                  const isActive = transportMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      onClick={() => setTransportMode(mode.id)}
                      className="flex-1 flex flex-col items-center gap-1 px-2 py-2 rounded-lg transition-colors hover:opacity-80"
                      style={{
                        background: isActive ? accentColor : 'var(--bg-panel)',
                        color: isActive ? 'white' : 'var(--text-muted)',
                        border: `2px solid ${isActive ? accentColor : 'var(--border-subtle)'}`,
                      }}
                    >
                      <mode.icon className="w-4 h-4" />
                      <span className="text-xs font-medium">{mode.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Time Duration */}
            <div className="mb-3">
              <label 
                className="block text-xs font-medium mb-1.5"
                style={{ color: 'var(--text-muted)' }}
              >
                Travel Time
              </label>
              
              <div className="flex flex-wrap gap-1.5 mb-2">
                {TIME_PRESETS.map((preset) => {
                  const isActive = timeMinutes === preset && !customTime;
                  return (
                    <button
                      key={preset}
                      onClick={() => handlePresetClick(preset)}
                      className="px-2.5 py-1 rounded-full text-xs font-medium transition-colors hover:opacity-80"
                      style={{
                        background: isActive ? accentColor : 'var(--bg-panel)',
                        color: isActive ? 'white' : 'var(--text-muted)',
                        border: `2px solid ${isActive ? accentColor : 'var(--border-subtle)'}`,
                      }}
                    >
                      {preset} min
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="1"
                  max="120"
                  placeholder="Custom"
                  value={customTime}
                  onChange={(e) => handleTimeChange(e.target.value)}
                  className="prism-input flex-1"
                  style={{ height: '36px' }}
                />
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>minutes</span>
              </div>
              <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>Max: 120 min</p>
            </div>

            {/* Error Display */}
            {error && (
              <div 
                className="mb-3 p-2.5 rounded-lg text-xs flex items-start gap-2"
                style={{ background: 'var(--color-error-bg)', color: 'var(--color-error)' }}
              >
                <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* Calculate Button */}
            <button
              onClick={calculateIsoline}
              disabled={loading || (!address && !location)}
              className="prism-btn prism-btn-primary w-full hover:brightness-110 transition-all"
              style={{ 
                background: `linear-gradient(135deg, ${accentColor} 0%, ${accentColor}dd 100%)`,
                boxShadow: `0 4px 12px ${accentColor}40`,
              }}
            >
              {loading ? (
                <><Loader2 className="w-4 h-4 prism-spinner" /> Calculating...</>
              ) : (
                <><Clock className="w-4 h-4" /> Calculate Area</>
              )}
            </button>

            {/* Result Legend */}
            {isoline && (
              <div 
                className="mt-3 p-3 rounded-xl"
                style={{ background: 'var(--bg-panel)' }}
              >
                <div 
                  className="text-xs font-medium mb-2"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Reachable Area
                </div>
                <div className="flex items-center gap-2 text-sm">
                  <div
                    className="w-4 h-4 rounded"
                    style={{ 
                      backgroundColor: isoline.color + '40', 
                      border: `2px solid ${isoline.color}` 
                    }}
                  />
                  <span style={{ color: 'var(--text-main)' }}>
                    Within <strong>{isoline.timeMinutes} min</strong> by {transportMode}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

      </div>

      {/* Footer */}
      {showBranding && (
        <div className="prism-footer">
          {companyLogo && (
            <img 
              src={companyLogo} 
              alt={companyName || 'Company logo'} 
              className="prism-footer-logo"
              onError={(e) => {
                (e.target as HTMLImageElement).style.display = 'none';
              }}
            />
          )}
          <span aria-label="Powered by MapQuest">
            {companyName && <span style={{ fontWeight: 600 }}>{companyName} · </span>}
            Powered by
          </span>
          <MapQuestPoweredLogo darkMode={darkMode} />
        </div>
      )}
    </div>
  );
}

