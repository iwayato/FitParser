import { useEffect } from 'react';
import {
    MapContainer,
    TileLayer,
    Polyline,
    CircleMarker,
    useMap,
} from 'react-leaflet'
import "leaflet/dist/leaflet.css";

const ROUTE_COLOR = '#0d9488';

// Frame the whole route once the container has its final size (dialogs animate in)
const FitRoute = ({ points }) => {
    const map = useMap();
    useEffect(() => {
        const fit = () => {
            map.invalidateSize();
            if (points.length) map.fitBounds(points, { padding: [24, 24] });
        };
        const id = setTimeout(fit, 0);
        return () => clearTimeout(id);
    }, [map, points]);
    return null;
};

const Map = ({ points, height = '100%', highlight = null }) => {
    if (!points?.length) return null;
    return (
        <MapContainer
            bounds={points}
            boundsOptions={{ padding: [24, 24] }}
            scrollWheelZoom={true}
            style={{ height, width: '100%' }}
        >
            <FitRoute points={points} />
            <TileLayer
                url='https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png'
                attribution='&copy; OpenStreetMap contributors'
            />
            <Polyline pathOptions={{ color: ROUTE_COLOR, weight: 4, opacity: 0.9 }} positions={points} />
            {/* Start and finish */}
            <CircleMarker center={points[0]} radius={7} pathOptions={{ color: 'white', weight: 3, fillColor: '#16a34a', fillOpacity: 1 }} />
            <CircleMarker center={points[points.length - 1]} radius={7} pathOptions={{ color: 'white', weight: 3, fillColor: '#dc2626', fillOpacity: 1 }} />
            {highlight && (
                <CircleMarker
                    center={highlight}
                    radius={8}
                    pathOptions={{ color: 'white', weight: 3, fillColor: '#f97316', fillOpacity: 1 }}
                />
            )}
        </MapContainer>
    )
}

export default Map;
