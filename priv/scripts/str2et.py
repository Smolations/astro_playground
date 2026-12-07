import argparse

import spiceypy

import mod_dir
import cli

parser = argparse.ArgumentParser(
  description='Convert a UTC date to ephemeris time (TDB seconds past J2000).',
  epilog='Outputs JSON: {"et": <float>}. See modules/cli.py for the error contract.',
)
parser.add_argument('date', help='a UTC date, e.g. 2026-01-01T00:00:00')
args = parser.parse_args()


if __name__ == '__main__':
  cli.run(lambda: { 'et': spiceypy.str2et( args.date ) })
