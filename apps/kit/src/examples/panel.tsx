import { Link04Icon, MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { Avatar, ChoiceField, IconButton, Item, Line, Menu, Panel, PlaceCard, SettingsRow, SettingsSection, Switch, Tags } from "alto-ui/kit";
import { useState } from "react";
import coffee from "./places/coffee.jpg";
import park from "./places/park.jpg";
import rooftops from "./places/rooftops.jpg";

const PLACES = [
  { id: "coffee", name: "Corner street espresso", image: coffee, kind: "Coffee shop", where: "12 Corner Street", rating: 4.1, day: "Friday, 14 May", time: "9:00", who: "ana", remind: true, booked: false, tags: ["Breakfast"] },
  { id: "rooftops", name: "Rooftop viewpoint", image: rooftops, kind: "Viewpoint", where: "Upper town", rating: 4.8, day: "Saturday, 15 May", time: "19:30", who: "bo", remind: true, booked: true, tags: ["Sunset", "Photos"] },
  { id: "park", name: "The long avenue", image: park, kind: "Park", where: "North of the square", rating: 4.6, day: "Sunday, 16 May", time: "11:00", who: "ana", remind: false, booked: false, tags: ["Walk"] },
];
const DAYS = ["Friday, 14 May", "Saturday, 15 May", "Sunday, 16 May"].map((day) => ({ value: day, label: day }));
const TIMES = ["9:00", "11:00", "13:00", "19:30"].map((time) => ({ value: time, label: time }));
const PEOPLE = [
  { value: "ana", label: "Ana Reis", media: <Avatar name="Ana Reis" size={18} /> },
  { value: "bo", label: "Bo Lind", media: <Avatar name="Bo Lind" size={18} /> },
];

export default function Trip() {
  const [places, setPlaces] = useState(PLACES);
  const [id, setId] = useState<string | undefined>("rooftops");
  const [width, setWidth] = useState(336);
  const place = places.find((p) => p.id === id);
  const set = (to: Partial<(typeof PLACES)[number]>) => setPlaces(places.map((p) => (p.id === id ? { ...p, ...to } : p)));
  return (
    <div style={{ width: "100%", height: 600 }}>
      <div style={{ display: "grid", gap: 12, width: "min(300px, 100%)" }}>
        {places.map((p) => (
          <PlaceCard key={p.id} title={p.name} image={p.image} rating={p.rating} kind={p.kind} status={p.booked ? "Booked" : "Not booked"} open onClick={() => setId(p.id)} />
        ))}
      </div>
      {place && (
        <Panel
          of={place.id}
          name={place.name}
          about={`${place.kind} · ${place.where}`}
          cover={<img src={place.image} alt="" />}
          top={120}
          width={width}
          onWidth={setWidth}
          actions={
            <Menu label="More" align="end" trigger={<IconButton icon={MoreHorizontalIcon} label="More" />}>
              <Item icon={Link04Icon}>Copy link</Item>
              <Line />
              <Item danger icon="trash">Remove from the trip</Item>
            </Menu>
          }
          foot={
            <button type="button" className={place.booked ? "solid-btn is-danger" : "solid-btn"} onClick={() => set({ booked: !place.booked })}>
              {place.booked ? "Cancel booking" : "Book"}
            </button>
          }
          onClose={() => setId(undefined)}
        >
          <SettingsSection>
            <SettingsRow label="Day">
              <ChoiceField value={place.day} options={DAYS} onChange={(day) => set({ day })} />
            </SettingsRow>
            <SettingsRow label="Time">
              <ChoiceField value={place.time} options={TIMES} onChange={(time) => set({ time })} />
            </SettingsRow>
            <SettingsRow label="Booked by">
              <ChoiceField value={place.who} options={PEOPLE} onChange={(who) => set({ who })} />
            </SettingsRow>
            <SettingsRow label="Remind everyone" about="An hour before it starts">
              <Switch on={place.remind} onChange={(remind) => set({ remind })} />
            </SettingsRow>
          </SettingsSection>
          <SettingsSection name="Tags">
            <Tags tags={place.tags} onChange={(tags) => set({ tags })} />
          </SettingsSection>
        </Panel>
      )}
    </div>
  );
}
