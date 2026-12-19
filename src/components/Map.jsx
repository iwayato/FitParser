import { useEffect } from 'react';
import {
    MapContainer,
    TileLayer,
    Polyline,
    Circle,
    CircleMarker,
    useMap,
} from 'react-leaflet'
import "leaflet/dist/leaflet.css";

const InvalidateSize = () => {
    const map = useMap();
    useEffect(() => {
        setTimeout(() => map.invalidateSize(), 0);
    }, [map]);
    return null;
};

const Map = ({ points, height = '100%', highlight = null }) => {
    return (
        <MapContainer
            center={[
                points.reduce((acc, cv) => acc + cv[0], 0) / points.length,
                points.reduce((acc, cv) => acc + cv[1], 0) / points.length
            ]}
            zoom={13}
            scrollWheelZoom={true}
            style={{ height, width: '100%' }}
        >
            <InvalidateSize />
            <TileLayer url='https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png' />
            <Polyline
                pathOptions={{color: 'blue', weight: 5}}
                positions={points}
            />
            <Circle
                center={points[0]}
                pathOptions={{color: 'green', fillOpacity: 1, weight: 20}}
            />
            <Circle
                center={points[points.length - 1]}
                pathOptions={{color: 'red', fillOpacity: 1, weight: 20}}
            />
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
