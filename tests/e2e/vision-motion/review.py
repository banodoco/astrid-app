"""Generate a private, self-contained review folder. Only explicit scene IDs are copied."""

from pathlib import Path
import os, json, subprocess

root = Path(__file__).resolve().parent
movies = Path(os.environ.get("MOTION_DIR", "test-results/vision-motion"))
folder = movies
folder.mkdir(exist_ok=True, parents=True)
# review question, rather than a blanket verdict, for each shot
clips = [
    (
        "Orbit",
        "turn",
        "A full turn",
        "Follow the horizon through midnight. The camera keeps one fixed angle throughout the rotation.",
    ),
    (
        "Orbit",
        "turn-before",
        "Previous turn",
        "Compare the height of the roof and the meadow as the old camera tips up and down.",
    ),
    (
        "Water",
        "current",
        "The mill stream",
        "Follow the broken bands of light downstream, under the bridge and around the bend.",
    ),
    (
        "Water",
        "moonlight",
        "Moonlit water",
        "Watch the short silver reflections travel over the pool.",
    ),
    (
        "Doorways",
        "sill",
        "A change of mind",
        "At three seconds the globe turns back past dawn. Watch Maple back up before stepping out again.",
    ),
    (
        "Doorways",
        "studio",
        "Closing the studio",
        "Follow Sienna’s head and tail through the left door while Fennec stays at the desk.",
    ),
    (
        "Doorways",
        "tent",
        "Under the canvas",
        "Watch the flap lift, then follow Daniel through the opening and out to the lunch tin.",
    ),
    (
        "Doorways",
        "meadow",
        "Three early risers",
        "Trace each animal from the mouth of the burrow to the edge of the pond.",
    ),
    (
        "Doorways",
        "burrow",
        "Setting out for tea",
        "Follow Pip and Milo through the opening and around the table.",
    ),
    (
        "Doorways",
        "threshold",
        "Across the sill",
        "Watch the twins take turns at the mill cottage door.",
    ),
    ("Page", "roadmap", "From hillside to roadmap", "Watch the bank through the panel, then follow the last lines beside Strategy as the blur clears."),
    (
        "Page",
        "edge",
        "Past the headline",
        "At 13:30, the balloons rise behind the text and pass beneath the translucent navigation bar.",
    ),
    (
        "Page",
        "roundtrip",
        "There and back",
        "Follow the first approach, the return to Astrid and the same shoreline on the second visit.",
    ),
    (
        "Page",
        "return-phone",
        "Phone round trip",
        "Follow the globe across two visits to Vision on a phone.",
    ),
    (
        "Page",
        "midnight",
        "Moonrise",
        "Follow the near clouds past the moon. The sky comes to rest as the ridge fills the frame.",
    ),
    (
        "Page",
        "arrival",
        "Arrival",
        "Watch the camera ease into the riverbank before the residents start moving.",
    ),
    (
        "Page",
        "before",
        "Previous arrival",
        "Compare where the globe first enters the frame in the two dawn recordings.",
    ),
    (
        "Page",
        "phone",
        "Phone arrival",
        "Check the rising horizon and the space between the story and the next chapter.",
    ),
    ("Sky", "skyroute", "The morning circuit", "Watch the swifts bank over the ridge and the plane leave the rails without a tap."),
    (
        "Sky",
        "plane",
        "The little airfield",
        "Follow the skids from takeoff through the last turn and the run down the rails.",
    ),
    (
        "Sky",
        "library",
        "The flying library",
        "Watch the balloons rise before the cabin, then follow the shadow across the ground to the far dock.",
    ),
    ("Hills", "wait", "A slow start", "Watch the quarry after sunrise. The sculptors pause before turning toward their work."),
    ("Hills", "chisel", "The apprentice", "Follow the mallet through two strikes and watch the apprentice copy the gesture."),
    (
        "Hills",
        "quarry",
        "The sculptors",
        "Follow both heads and tail tips around the plinth.",
    ),
    (
        "Hills",
        "hammer",
        "Chisel and stone",
        "Check contact and the space between the two strokes.",
    ),
    (
        "Hills",
        "watch",
        "First stars",
        "Follow the astronomer out of the shelter, around the corner and up to the eyepiece.",
    ),
    (
        "Hills",
        "watchdawn",
        "Daybreak",
        "Watch the bend in the path as the astronomer goes home.",
    ),
    (
        "Hills",
        "watchlight",
        "Walking to work",
        "Look for the first visible paw at the edge of the shelter.",
    ),
    (
        "Hills",
        "watchfocus",
        "Adjusting the lens",
        "Follow the eye line as the telescope moves.",
    ),
    (
        "Hills",
        "watchlog",
        "Field notes",
        "Watch the movement between the instrument and the page.",
    ),
    ("Meadow", "leaf", "One more catch", "Watch Ash toss and catch the leaf on each tap."),
    (
        "Meadow",
        "ball",
        "The stitched ball",
        "Follow the foot, the bounce and the separation from the door.",
    ),
    (
        "Meadow",
        "door",
        "Out of the hillside",
        "Check the threshold and the space between the ball and the door.",
    ),
    ("Meadow", "knock", "A knock", "Check the hinge and the response."),
    ("Meadow", "sheep", "The bell", "Watch for a quiet start before the touch."),
    ("Meadow", "tea", "Tea for two", "Follow the cups and paws across the table."),
    (
        "River",
        "elder",
        "Down to the water",
        "Follow the cap and shoulders past the door and along the bank.",
    ),
    (
        "River",
        "elder-home",
        "Back to the house",
        "Check the final steps before the door shuts.",
    ),
    (
        "River",
        "elder-fish",
        "At the pool",
        "Read the fisherman’s reaction to the splash.",
    ),
    (
        "River",
        "fish-after",
        "A ripple",
        "Watch the water, the fish and the small answering glance.",
    ),
    ("River", "fish", "The river pool", "Watch the splash and the answering glance."),
    (
        "River",
        "bridge",
        "Crossing the bridge",
        "Follow the two tails as they turn for home.",
    ),
    (
        "River",
        "millwork",
        "At the mill",
        "Watch the tools, the hands and the wheel in sequence.",
    ),
    (
        "River",
        "daybreak",
        "Going to work",
        "Follow both workers from the threshold to the wheel.",
    ),
]
manifest = []
for group, key, title, note in clips:
    path = movies / (key + ".mp4")
    if not path.exists():
        continue
    s = json.loads(
        subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-select_streams",
                "v:0",
                "-show_entries",
                "stream=duration,nb_frames,width,height,r_frame_rate",
                "-of",
                "json",
                str(path),
            ]
        )
    )["streams"][0]
    a, b = map(int, s["r_frame_rate"].split("/"))
    fps = a / b
    assert int(s["nb_frames"]) > 1 and float(s["duration"]) > 1

    manifest.append(
        dict(
            group=group,
            key=key,
            title=title,
            note=note,
            fps=fps,
            duration=float(s["duration"]),
            frames=int(s["nb_frames"]),
        )
    )
if not manifest:
    raise SystemExit("Record a shot first")
(folder / "index.html").write_text(
    (root / "motion-player.html")
    .read_text()
    .replace("/*MANIFEST*/[]", json.dumps(manifest, ensure_ascii=False))
)
(folder / "shots.json").write_text(json.dumps(manifest, indent=2))
print(
    len(manifest),
    "clips",
    round(sum(s["duration"] for s in manifest), 1),
    "seconds",
    folder,
)
