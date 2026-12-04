"""Convert the HIRA drug standard code CSV into static lookup files."""

import argparse
import csv
import json
import re
from collections import Counter, defaultdict
from pathlib import Path
from tempfile import TemporaryDirectory


def valid_kd(code):
    if not re.fullmatch(r"[0-9]{13}", code):
        return False
    return sum(int(digit) * (1, 3)[i % 2] for i, digit in enumerate(code)) % 10 == 0


def read_catalog(source, encoding):
    products = {}
    conflicting_codes = set()
    counts = Counter()

    with source.open(encoding=encoding, newline="") as stream:
        rows = csv.reader(stream, strict=True)
        header = next(rows, [])
        required_columns = ("표준코드", "한글상품명", "품목기준코드")
        if any(header.count(column) != 1 for column in required_columns):
            raise ValueError("Expected the HIRA CSV columns: " + ", ".join(required_columns))
        code_column, name_column, item_column = map(header.index, required_columns)

        for row in rows:
            if not row:
                continue
            if len(row) != len(header):
                raise ValueError(f"Unexpected number of columns on line {rows.line_num}")
            counts["rows"] += 1
            code = row[code_column].strip()
            name = row[name_column].strip()
            item_id = row[item_column].strip()
            if not valid_kd(code) or not name:
                counts["invalid"] += 1
                continue

            identity = (name, item_id)
            if code in products:
                if products[code] == identity:
                    counts["duplicates"] += 1
                else:
                    conflicting_codes.add(code)
            else:
                products[code] = identity

    shards = defaultdict(dict)
    for code, (name, _) in sorted(products.items()):
        if code not in conflicting_codes:
            shards[code[:7]][code] = name
    if not shards:
        raise ValueError("No valid, unambiguous product codes found")
    counts["conflicts"] = len(conflicting_codes)
    return shards, counts


def write_catalog(shards, output):
    output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output) as staging:
        for prefix, names in shards.items():
            path = Path(staging) / f"{prefix}.json"
            with path.open("w", encoding="utf-8", newline="\n") as stream:
                json.dump(names, stream, ensure_ascii=False, indent=0, separators=(",", ":"))
                stream.write("\n")

        for path in Path(staging).iterdir():
            path.replace(output / path.name)

    for path in output.glob("*.json"):
        if re.fullmatch(r"[0-9]{7}", path.stem) and path.stem not in shards:
            path.unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path, help="The official HIRA CSV downloaded from data.go.kr")
    parser.add_argument("--encoding", default="cp949", help="Input encoding (default: cp949)")
    parser.add_argument(
        "--output",
        type=Path,
        default=Path(__file__).resolve().parent,
        help="Catalog-only output directory (default: the directory of this script)",
    )
    args = parser.parse_args()

    shards, counts = read_catalog(args.csv, args.encoding)
    write_catalog(shards, args.output)
    size = sum(len(shard) for shard in shards.values())
    print(f"{size:,} codes in {len(shards):,} files from {counts['rows']:,} rows")
    print(
        f"Invalid rows: {counts['invalid']:,}, duplicates: {counts['duplicates']:,}, "
        f"conflicting codes omitted: {counts['conflicts']:,}"
    )


if __name__ == "__main__":
    main()
