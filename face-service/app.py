"""ArcFace similarity for the poster QA gate (InsightFace buffalo_l, CPU)."""
import base64

import cv2
import numpy as np
from fastapi import FastAPI, HTTPException
from insightface.app import FaceAnalysis
from pydantic import BaseModel

analyzer = FaceAnalysis(name="buffalo_l", providers=["CPUExecutionProvider"])
analyzer.prepare(ctx_id=-1, det_size=(640, 640))
app = FastAPI()


class SimilarityRequest(BaseModel):
    reference: str
    candidate: str


def faces(encoded: str):
    image = cv2.imdecode(np.frombuffer(base64.b64decode(encoded), np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise HTTPException(status_code=400, detail="Not a decodable image")
    return analyzer.get(image)


@app.post("/similarity")
def similarity(request: SimilarityRequest) -> dict:
    """Cosine similarity between the reference's largest face and its best match in the candidate."""
    reference, candidate = faces(request.reference), faces(request.candidate)
    if not reference or not candidate:
        return {"similarity": None}
    anchor = max(reference, key=lambda f: (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]))
    return {"similarity": float(max(np.dot(anchor.normed_embedding, face.normed_embedding) for face in candidate))}


class FacesRequest(BaseModel):
    image: str


@app.post("/faces")
def detect(request: FacesRequest) -> dict:
    """Every detected face as a box normalised to 0..1 ([x1, y1, x2, y2]) with its detection score, largest first."""
    image = cv2.imdecode(np.frombuffer(base64.b64decode(request.image), np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise HTTPException(status_code=400, detail="Not a decodable image")
    height, width = image.shape[:2]
    found = []
    for face in analyzer.get(image):
        x1, y1, x2, y2 = (float(v) for v in face.bbox)
        box = [
            max(0.0, x1 / width),
            max(0.0, y1 / height),
            min(1.0, x2 / width),
            min(1.0, y2 / height),
        ]
        found.append({"bbox": box, "score": float(face.det_score)})
    found.sort(key=lambda f: (f["bbox"][2] - f["bbox"][0]) * (f["bbox"][3] - f["bbox"][1]), reverse=True)
    return {"faces": found}


@app.get("/health")
def health() -> dict:
    return {"status": "ok"}
