import { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-csp-worker.js?url';
import type { LatLng } from '../../types';

maplibregl.setWorkerUrl(maplibreWorkerUrl);

interface LiveMapProps {
  pickup: LatLng;
  dropoff: LatLng;
  rider: LatLng | null;
  kitchenName: string;
  dropoffLabel: string;
}

const ROUTE_SOURCE_ID = 'tl-route-line';
const RIDER_LEG_SOURCE_ID = 'tl-rider-leg-line';

function buildRouteFeature(a: LatLng, b: LatLng) {
  return {
    type: 'Feature' as const,
    properties: {},
    geometry: {
      type: 'LineString' as const,
      coordinates: [
        [a.lng, a.lat],
        [b.lng, b.lat],
      ],
    },
  };
}

export function LiveMap({
  pickup,
  dropoff,
  rider,
  kitchenName,
  dropoffLabel,
}: LiveMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const riderMarkerRef = useRef<maplibregl.Marker | null>(null);
  const [mapFailed, setMapFailed] = useState(false);

  const shortKitchen = kitchenName.length > 22 ? `${kitchenName.slice(0, 20)}…` : kitchenName;
  const shortDropoff = dropoffLabel.length > 26 ? `${dropoffLabel.slice(0, 24)}…` : dropoffLabel;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    if (
      !Number.isFinite(pickup.lat) ||
      !Number.isFinite(pickup.lng) ||
      !Number.isFinite(dropoff.lat) ||
      !Number.isFinite(dropoff.lng)
    ) {
      setMapFailed(true);
      return;
    }

    try {
      const map = new maplibregl.Map({
        container: el,
        style: {
          version: 8,
          sources: {
            osm: {
              type: 'raster',
              tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
              tileSize: 256,
              attribution: '&copy; OpenStreetMap contributors',
            },
          },
          layers: [
            {
              id: 'osm-tiles',
              type: 'raster',
              source: 'osm',
              paint: {
                'raster-saturation': -0.25,
                'raster-brightness-min': 0.08,
              },
            },
          ],
        },
        center: [
          (pickup.lng + dropoff.lng) / 2,
          (pickup.lat + dropoff.lat) / 2,
        ],
        zoom: 13,
      });

      map.on('error', () => {
        // Keep map usable even if an external tile fails
      });

      const makePin = (
        roleTag: string,
        sublabel: string | null,
        bg: string,
        fg: string,
        dotColor: string,
        zIndex: string
      ) => {
        const wrapper = document.createElement('div');
        wrapper.setAttribute('data-map-pin', roleTag);
        wrapper.style.cssText = `
          display:flex;flex-direction:column;align-items:center;
          pointer-events:none;z-index:${zIndex};
        `;

        const pill = document.createElement('div');
        pill.style.cssText = `
          background:${bg};color:${fg};border:1.5px solid #1C1613;
          padding:3px 7px;font-family:'IBM Plex Mono',monospace;
          font-size:10px;font-weight:700;box-shadow:2px 2px 0 #1C1613;
          white-space:nowrap;line-height:1.2;
        `;
        pill.textContent = sublabel ? `${roleTag} · ${sublabel}` : roleTag;

        const stem = document.createElement('div');
        stem.style.cssText = `
          width:2px;height:6px;background:#1C1613;
        `;

        const dot = document.createElement('div');
        dot.style.cssText = `
          width:11px;height:11px;border-radius:999px;
          background:${dotColor};border:2px solid #1C1613;
          box-shadow:0 0 0 2px #FFFDF9;
        `;

        wrapper.appendChild(pill);
        wrapper.appendChild(stem);
        wrapper.appendChild(dot);
        return wrapper;
      };

      const initialRider =
        rider && Number.isFinite(rider.lat) && Number.isFinite(rider.lng)
          ? rider
          : pickup;

      map.on('load', () => {
        if (!map.getSource(ROUTE_SOURCE_ID)) {
          map.addSource(ROUTE_SOURCE_ID, {
            type: 'geojson',
            data: buildRouteFeature(pickup, dropoff),
          });
          map.addLayer({
            id: 'tl-route-dashed',
            type: 'line',
            source: ROUTE_SOURCE_ID,
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': '#1C1613',
              'line-width': 3,
              'line-dasharray': [2, 2],
              'line-opacity': 0.75,
            },
          });
        }

        if (!map.getSource(RIDER_LEG_SOURCE_ID)) {
          map.addSource(RIDER_LEG_SOURCE_ID, {
            type: 'geojson',
            data: buildRouteFeature(initialRider, dropoff),
          });
          map.addLayer({
            id: 'tl-rider-leg-solid',
            type: 'line',
            source: RIDER_LEG_SOURCE_ID,
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': '#C93118',
              'line-width': 3.5,
              'line-opacity': 0.9,
            },
          });
        }
      });

      new maplibregl.Marker({
        element: makePin('KITCHEN', shortKitchen, '#1C1613', '#FFFDF9', '#E59F10', '2'),
        anchor: 'bottom',
      })
        .setLngLat([pickup.lng, pickup.lat])
        .addTo(map);

      new maplibregl.Marker({
        element: makePin('DROP-OFF', shortDropoff, '#245434', '#FFFDF9', '#245434', '3'),
        anchor: 'bottom',
      })
        .setLngLat([dropoff.lng, dropoff.lat])
        .addTo(map);

      const riderMarker = new maplibregl.Marker({
        element: makePin('RIDER', null, '#C93118', '#FFFDF9', '#C93118', '4'),
        anchor: 'bottom',
        offset: [0, -18],
      })
        .setLngLat([initialRider.lng, initialRider.lat])
        .addTo(map);

      const points: LatLng[] = [pickup, dropoff];
      if (rider && Number.isFinite(rider.lat) && Number.isFinite(rider.lng)) {
        points.push(rider);
      }
      const minLng = Math.min(...points.map((p) => p.lng));
      const maxLng = Math.max(...points.map((p) => p.lng));
      const minLat = Math.min(...points.map((p) => p.lat));
      const maxLat = Math.max(...points.map((p) => p.lat));
      if (minLng !== maxLng || minLat !== maxLat) {
        const bounds = new maplibregl.LngLatBounds([minLng, minLat], [maxLng, maxLat]);
        map.fitBounds(bounds, { padding: 72, maxZoom: 14.5, duration: 0 });
      }

      mapRef.current = map;
      riderMarkerRef.current = riderMarker;

      return () => {
        map.remove();
        mapRef.current = null;
        riderMarkerRef.current = null;
      };
    } catch {
      setMapFailed(true);
    }
  }, [pickup.lat, pickup.lng, dropoff.lat, dropoff.lng, shortKitchen, shortDropoff]);

  useEffect(() => {
    if (!rider || !Number.isFinite(rider.lat) || !Number.isFinite(rider.lng)) return;
    if (riderMarkerRef.current) {
      riderMarkerRef.current.setLngLat([rider.lng, rider.lat]);
    }
    const map = mapRef.current;
    if (map) {
      const src = map.getSource(RIDER_LEG_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
      if (src) {
        src.setData(buildRouteFeature(rider, dropoff));
      }
      const points: LatLng[] = [pickup, dropoff, rider];
      const minLng = Math.min(...points.map((p) => p.lng));
      const maxLng = Math.max(...points.map((p) => p.lng));
      const minLat = Math.min(...points.map((p) => p.lat));
      const maxLat = Math.max(...points.map((p) => p.lat));
      if (minLng !== maxLng || minLat !== maxLat) {
        map.fitBounds(
          new maplibregl.LngLatBounds([minLng, minLat], [maxLng, maxLat]),
          { padding: 72, maxZoom: 14.5, duration: 400 }
        );
      }
    }
  }, [rider, pickup, dropoff]);

  if (mapFailed) {
    return (
      <div
        className="tl-mono"
        style={{
          height: '340px',
          backgroundColor: '#F2EAE0',
          border: '1.5px solid #1C1613',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '20px',
          textAlign: 'center',
          fontSize: '12px',
          color: '#3B2E26',
          gap: '8px',
        }}
      >
        <strong>LIVE ROUTE COORDINATES</strong>
        <span>
          Kitchen ({kitchenName}): {pickup.lat.toFixed(4)}, {pickup.lng.toFixed(4)}
        </span>
        <span>
          Drop-off ({dropoffLabel}): {dropoff.lat.toFixed(4)}, {dropoff.lng.toFixed(4)}
        </span>
        {rider && (
          <span style={{ color: '#C93118', fontWeight: 700 }}>
            Rider GPS: {rider.lat.toFixed(4)}, {rider.lng.toFixed(4)}
          </span>
        )}
      </div>
    );
  }

  return (
    <div>
      <div
        ref={containerRef}
        aria-label={`Live delivery map from ${kitchenName} to ${dropoffLabel}`}
        style={{
          width: '100%',
          height: '360px',
          borderRadius: '8px',
          border: '1.5px solid #1C1613',
          overflow: 'hidden',
        }}
      />
      <div
        className="tl-mono"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '10px',
          marginTop: '10px',
          fontSize: '11px',
          color: '#3B2E26',
        }}
      >
        <span>
          <strong style={{ color: '#1C1613' }}>● KITCHEN:</strong> {kitchenName} ({pickup.lat.toFixed(4)}, {pickup.lng.toFixed(4)})
        </span>
        <span>
          <strong style={{ color: '#C93118' }}>● RIDER:</strong>{' '}
          {rider ? `${rider.lat.toFixed(4)}, ${rider.lng.toFixed(4)}` : 'At kitchen / awaiting GPS'}
        </span>
        <span>
          <strong style={{ color: '#245434' }}>● DROP-OFF:</strong> {dropoffLabel} ({dropoff.lat.toFixed(4)}, {dropoff.lng.toFixed(4)})
        </span>
      </div>
    </div>
  );
}
