"""The car browser's pictures of an Assetto Corsa car (scripts/mods/importers/ac-car.ts), each a 480 x 270 WebP: a
skin's preview filling the frame (centred, its overflow cropped), or the car's badge inside it on a transparent ground.

    python -P scripts/cars/ac_car_thumbs.py <jobs.json>

jobs.json: [{"src": <picture>, "out": <.webp>, "fit": "cover" | "contain"}, ...]. A picture that can't be read is
said and not written, and the importer does without it. Pillow alone, so it runs wherever the importer runs (the
launcher's converter has no image library in Node).
"""
import json
import os
import sys

from PIL import Image, ImageOps

SIZE = (480, 270)


def thumb(src, out, fit):
    im = Image.open(src)
    im.load()
    if fit == 'cover':
        ImageOps.fit(im.convert('RGB'), SIZE, Image.LANCZOS).save(out, format='WEBP', quality=82)
        return
    im = im.convert('RGBA')
    k = min(SIZE[0] / im.width, SIZE[1] / im.height)
    im = im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS)
    ground = Image.new('RGBA', SIZE, (0, 0, 0, 0))
    ground.paste(im, ((SIZE[0] - im.width) // 2, (SIZE[1] - im.height) // 2), im)
    ground.save(out, format='WEBP', quality=82, alpha_quality=90)


def main():
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    for job in json.load(open(sys.argv[1], encoding='utf-8')):
        try:
            thumb(job['src'], job['out'], job.get('fit', 'cover'))
        except Exception as e:
            # Any picture the library can't take (damaged, a format it doesn't know, one too large to open) is left
            # out, never the end of the import: a car shows without a picture as well
            name = os.path.join(os.path.basename(os.path.dirname(job['src'])), os.path.basename(job['src']))
            print(f"warning: {name} was not made into a picture, so the car browser does without it ({type(e).__name__}: {e})")
            if os.path.exists(job['out']):
                os.remove(job['out'])


if __name__ == '__main__':
    # Its one caller is the car importer, which carries on without the pictures when this stops: so a plain indented
    # line, never a `failed:` one, which the launcher would keep as the reason for a later, unrelated failure
    try:
        main()
    except SystemExit as err:
        if isinstance(err.code, str):
            print(err.code, file=sys.stderr)
            print("  the pictures weren't made: name the JSON list of pictures to make", file=sys.stderr)
            sys.exit(1)
        raise
    except Exception as err:
        # The list itself unreadable (each picture's own failure is a warning, above)
        print(f"  the pictures weren't made: their list couldn't be read ({type(err).__name__}: {err})", file=sys.stderr)
        sys.exit(1)
