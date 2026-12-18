import SidebarButton from "./SidebarButton";
import React from "react";
import { ALBUM_PHOTO_SLOTS } from "../services/AlbumPhotoSelects";
import PhotoImage from "./PhotoImage";

export default function AlbumSelects({ assignments, photosByKey, selected, saving, onAssign }) {
    return (
            <div className="album-selects-slots">
                {ALBUM_PHOTO_SLOTS.map(({ id, label, format }) => {
                    const photo = photosByKey.get(assignments[id]);
                    return (
                        <div key={id} data-album-slot={id} className="album-selects-slot">
                            <div className="album-selects-slot-title">
                                <strong>{label}</strong>
                                {format && <small>{format}</small>}
                            </div>
                            <div className="album-selects-thumb album-thumbnail-frame">
                                {photo ? <PhotoImage photo={photo} profile="thumbnail" role="browser"
                                    alt={photo.name} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                                    : assignments[id] ? <span aria-label="Photo unavailable">—</span>
                                        : <SidebarButton className="album-pick-action" disabled={!selected || saving}
                                            onClick={() => onAssign(id, selected)}
                                            title="Assign selected photo" aria-label={`Assign selected photo to ${label}`}>+</SidebarButton>}
                                {assignments[id] && <SidebarButton className="album-thumbnail-remove" disabled={saving}
                                    title={`Remove ${label} photo`} aria-label={`Remove ${label} photo`}
                                    onClick={() => onAssign(id, null)}>×</SidebarButton>}
                            </div>
                            {photo && <small className="album-selects-filename" title={photo.name}>{photo.name}</small>}
                        </div>
                    );
                })}
            </div>
    );
}
