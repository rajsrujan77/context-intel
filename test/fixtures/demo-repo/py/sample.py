import os
from math import sqrt


class Worker:
    def run(self, value):
        print(value)
        return sqrt(value)


def helper(value):
    worker = Worker()
    return worker.run(value)
