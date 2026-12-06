"""Optional Open Model Zoo classification of short review windows."""
import hashlib
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

from media import sampled_images

MODEL_ID = "omz-action-recognition-0001-fp16-v1"
BASE = "https://storage.openvinotoolkit.org/repositories/open_model_zoo/2023.0/models_bin/1/action-recognition-0001/"
FILES = {
    "encoder.xml": "db66d8d37aa48b197bc30b7e3f6f1cba0b8e9697038ffb54757eaa99f2843702eae0c8b5537ea5d3e2bb5ff02ff0eb3b",
    "encoder.bin": "69feda3a3e9d3c2cac288d5d34a4b86243be087204fb453508e98f68d4b73c2d3ab6d8ed34c3dd7fdc6ca618496ad4f8",
    "decoder.xml": "a66dcdb8efa8ab5ab0231cfe92fd5c39fc8849cc3abdd495f889bdae738b2f3d504becbc64f06434909a6eb0cb7b234e",
    "decoder.bin": "5ab91a287b80af26ca34be6014e41f74441f842206760d1372ede295e350fc27a32b059304a4fe06b288ab7c35e66b37",
    "kinetics.txt": "f60dc360c1003ab7f9b9189c39b1d36b011ef764bd50ce749d9bd35bbf5bb1430cd16a3b2830ef0c44233a6f59c2559b",
}
LABELS_URL = "https://storage.openvinotoolkit.org/repositories/openvino_notebooks/data/data/text/kinetics.txt"
ACTION_HINTS = {
    "push up": "שכיבות סמיכה", "pull ups": "מתח", "squat": "סקוואט", "lunge": "מכרע",
    "situp": "כפיפות בטן", "sit up": "כפיפות בטן", "deadlifting": "דדליפט",
    "skipping rope": "קפיצה בחבל", "doing aerobics": "אירובי",
    "climbing a rope": "טיפוס חבל", "stretching arm": "מתיחת ידיים", "stretching leg": "מתיחת רגליים",
    "exercising with an exercise ball": "תרגיל עם כדור פיזיו",
    "bench pressing": "לחיצת חזה", "clean and jerk": "הנפת משקולות",
    "front raises": "הרמה קדמית",
}


def valid(path, checksum):
    if not path.is_file():
        return False
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha384").hexdigest() == checksum


def setup(folder):
    folder.mkdir(parents=True, exist_ok=True)
    for name, checksum in FILES.items():
        destination = folder / name
        if valid(destination, checksum):
            continue
        part, _ = name.split(".")
        asset = f"action-recognition-0001-{part}"
        remote = LABELS_URL if name == "kinetics.txt" else f"{BASE}{asset}/FP16/{asset}{destination.suffix}"
        temporary = None
        try:
            with NamedTemporaryFile(dir=folder, delete=False) as output:
                temporary = Path(output.name)
                with urlopen(remote, timeout=50) as response:
                    while data := response.read(1024 * 1024):
                        output.write(data)
            if not valid(temporary, checksum):
                raise ValueError(f"Open Model Zoo checksum mismatch: {name}")
            temporary.replace(destination)
        finally:
            if temporary:
                temporary.unlink(missing_ok=True)


def openvino_core():
    os.environ["OPENVINO_TELEMETRY_OPTOUT"] = "1"
    from openvino import Core

    return Core()


class LocalActions:
    def __init__(self, folder, requested):
        for name, checksum in FILES.items():
            if not valid(folder / name, checksum):
                raise ValueError("Action model files missing or invalid. Run setup-actions.")
        self.core = openvino_core()
        self.folder = folder
        self.labels = (folder / "kinetics.txt").read_text(encoding="utf-8").splitlines()
        if len(self.labels) != 400:
            raise ValueError("Unexpected Kinetics label count")
        self.requested = requested
        self.devices = list(self.core.available_devices)
        self.warning = None
        if requested in ("auto", "gpu") and any(item.startswith("GPU") for item in self.devices):
            try:
                self.compile("GPU")
                return
            except RuntimeError as error:
                self.warning = f"GPU compile failed: {str(error).splitlines()[0]}"
        if requested == "gpu" and not self.warning:
            self.warning = "OpenVINO GPU device unavailable"
        self.compile("CPU")

    def compile(self, device):
        config = {"INFERENCE_NUM_THREADS": 2, "NUM_STREAMS": 1, "INFERENCE_PRECISION_HINT": "f32"} if device == "CPU" else {}
        self.encoder = self.core.compile_model(self.folder / "encoder.xml", device, config)
        self.decoder = self.core.compile_model(self.folder / "decoder.xml", device, config)
        self.device = device

    def classify(self, path, info, center, check):
        start = min(max(0, center - .55), max(0, info["duration"] - 16 / 15))
        end = min(info["duration"], start + 16 / 15)
        if end - start < .8:
            return []
        images = list(sampled_images(path, info, start, end, 15, 224, 224, check))
        if len(images) < 12:
            return []
        try:
            return self.predict(images, check)
        except RuntimeError:
            if self.device != "GPU":
                raise
            self.warning = "OpenVINO GPU inference failed; continued on CPU"
            self.compile("CPU")
            return self.predict(images, check)

    def predict(self, images, check):
        import numpy as np

        frames = [image for _, image in images[:16]]
        frames.extend([frames[-1]] * (16 - len(frames)))
        embeddings = []
        for frame in frames:
            check()
            encoded = self.encoder(np.ascontiguousarray(frame.transpose(2, 0, 1)[None], dtype=np.float32))
            embeddings.append(next(iter(encoded.values())).reshape(512))
        decoded = self.decoder(np.asarray(embeddings, dtype=np.float32)[None])
        logits = next(iter(decoded.values())).reshape(400)
        weights = np.exp(logits - logits.max())
        probabilities = weights / weights.sum()
        order = np.argsort(probabilities)[-3:][::-1]
        return [
            {"label": self.labels[index], "score": round(float(probabilities[index]), 4),
             "hint": ACTION_HINTS.get(self.labels[index])}
            for index in order
        ]
