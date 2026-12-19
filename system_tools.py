"""Battery, time and basic device diagnostics."""
from datetime import datetime

try:
    import psutil
except ImportError:
    psutil = None


def time_date(text: str = "") -> str:
    now = datetime.now()
    if "date" in text or "day" in text:
        return now.strftime("Today is %A, %d %B %Y.")
    return now.strftime("It is %I:%M %p.")


def report(text: str = "") -> str:
    if psutil is None:
        return "System diagnostics need the psutil package. Install it with pip."
    parts = []
    if "battery" in text or "charging" in text or not any(k in text for k in ("cpu", "ram", "memory")):
        battery = psutil.sensors_battery() if hasattr(psutil, "sensors_battery") else None
        if battery:
            state = "charging" if battery.power_plugged else "not charging"
            parts.append(f"Battery is at {int(battery.percent)} percent and {state}.")
        else:
            parts.append("I can't read the battery on this device.")
    if "cpu" in text:
        parts.append(f"CPU usage is {psutil.cpu_percent(interval=0.5)} percent.")
    if "ram" in text or "memory" in text:
        parts.append(f"Memory usage is {psutil.virtual_memory().percent} percent.")
    return " ".join(parts)
